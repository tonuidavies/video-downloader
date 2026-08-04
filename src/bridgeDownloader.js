// ==========================================
// Native half of the in-page download bridge.
//
// Exposes the same controller shape as the other engines
//     { promise, pause(), resume(), cancel(), isPaused() }
// so it slots straight into runEngines() and the download manager doesn't need
// to know which client fetched the bytes.
//
// It owns no socket. The page does the fetching; this side receives base64
// chunks, appends them to a file, and acks so the page reads the next one.
// ==========================================
import ReactNativeBlobUtil from 'react-native-blob-util';

import { toUri } from './downloader';
import {
	buildBridgeScript,
	ackScript,
	bridgeErrorMessage,
	BRIDGE_MAX_BYTES,
	BRIDGE_START_TIMEOUT_MS,
	BRIDGE_STALL_TIMEOUT_MS,
} from './webviewBridge';

const fs = ReactNativeBlobUtil.fs;
const TICK_MS = 500;

/**
 * A registry of in-flight bridge downloads, keyed by id.
 *
 * HomeScreen owns the WebView, so it routes bridge messages here rather than
 * this module reaching for a ref it has no business holding.
 */
const active = new Map();

/**
 * How this module reaches the WebView.
 *
 * HomeScreen owns the ref and registers the injector on mount. The download
 * manager asks whether one exists before offering the bridge as an engine —
 * without a live page there is no session to borrow, which is the entire point.
 */
let injector = null;
let activityListener = null;

export const setBridgeInjector = (fn) => {
	injector = fn;
};
export const getBridgeInjector = () => injector;

/** HomeScreen subscribes so it can keep the WebView mounted mid-transfer. */
export const setBridgeActivityListener = (fn) => {
	activityListener = fn;
};

const notifyActivity = () => {
	try {
		activityListener && activityListener(active.size > 0);
	} catch (e) {}
};

/** Called by HomeScreen for every `t:'dl'` message the WebView posts. */
export function handleBridgeMessage(msg) {
	const session = active.get(msg.id);
	if (session) session.onMessage(msg);
}

export const hasActiveBridge = () => active.size > 0;

/**
 * @param {object}   opts
 * @param {string}   opts.url
 * @param {string}   opts.destPath
 * @param {object}   opts.probe          probeRemote() result; size gates the cap
 * @param {function} opts.injectJs       runs a script inside the WebView
 * @param {function}[opts.onProgress]
 * @param {function}[opts.onStatus]
 */
export function startBridgeDownload({
	url,
	destPath,
	probe = null,
	injectJs,
	onProgress,
	onStatus,
}) {
	const id = `b${Date.now()}${Math.random().toString(36).slice(2, 6)}`;

	const state = {
		cancelled: false,
		paused: false,
		finished: false,
		received: 0,
		total: probe?.size || 0,
		nextSeq: 1,
		writing: Promise.resolve(),
	};

	let resolveRun;
	let rejectRun;
	const runPromise = new Promise((res, rej) => {
		resolveRun = res;
		rejectRun = rej;
	});

	const emitStatus = (s) => {
		try {
			onStatus && onStatus(s);
		} catch (e) {}
	};

	// ---- progress ----------------------------------------------------------
	let ticker = null;
	let lastTick = Date.now();
	let lastReceived = 0;

	const emit = (speed) => {
		try {
			onProgress &&
				onProgress({
					received: state.received,
					total: state.total,
					percent: state.total > 0 ? Math.min(1, state.received / state.total) : 0,
					speed,
					speeds: speed > 0 ? [speed] : [],
					connections: 1,
				});
		} catch (e) {}
	};

	const startTicker = () => {
		if (ticker) return;
		lastTick = Date.now();
		lastReceived = state.received;
		ticker = setInterval(() => {
			const now = Date.now();
			const dt = Math.max(1, now - lastTick) / 1000;
			const speed = Math.max(0, (state.received - lastReceived) / dt);
			lastTick = now;
			lastReceived = state.received;
			emit(speed);
		}, TICK_MS);
	};

	const stopTicker = () => {
		if (ticker) clearInterval(ticker);
		ticker = null;
	};

	// ---- watchdog ----------------------------------------------------------
	// The page can die silently (navigation, reload, crash) and would otherwise
	// leave the job spinning forever.
	let watchdog = null;
	const armWatchdog = (ms) => {
		if (watchdog) clearTimeout(watchdog);
		watchdog = setTimeout(() => {
			fail(new Error('The page stopped sending data.'));
		}, ms);
	};
	const clearWatchdog = () => {
		if (watchdog) clearTimeout(watchdog);
		watchdog = null;
	};

	// ---- teardown ----------------------------------------------------------
	const cleanup = () => {
		stopTicker();
		clearWatchdog();
		active.delete(id);
		notifyActivity();
	};

	const fail = (err) => {
		if (state.finished) return;
		state.finished = true;
		cleanup();
		fs.unlink(destPath).catch(() => {});
		rejectRun(err);
	};

	const succeed = async () => {
		if (state.finished) return;
		state.finished = true;
		cleanup();
		try {
			const st = await fs.stat(destPath);
			const size = Number(st?.size) || 0;
			if (size <= 0) throw new Error('The page produced an empty file.');
			state.received = size;
			state.total = size;
			emit(0);
			emitStatus('done');
			resolveRun({
				path: destPath,
				uri: toUri(destPath),
				size,
				connections: 1,
				via: 'webview',
			});
		} catch (e) {
			rejectRun(e);
		}
	};

	// ---- message handling --------------------------------------------------
	const onMessage = (msg) => {
		if (state.cancelled || state.finished) return;

		if (msg.ev === 'meta') {
			if (msg.size > 0) state.total = msg.size;
			// Refuse before the page starts buffering, not after.
			if (msg.size > BRIDGE_MAX_BYTES) {
				fail(
					new Error(
						`File is too large for in-page download (${Math.round(
							msg.size / 1024 / 1024,
						)} MB).`,
					),
				);
				return;
			}
			armWatchdog(BRIDGE_STALL_TIMEOUT_MS);
			return;
		}

		if (msg.ev === 'chunk') {
			// Out-of-order or duplicate chunk: the file would be silently corrupt,
			// so stop rather than write it.
			if (msg.seq !== state.nextSeq) {
				fail(new Error(`Chunk out of order (expected ${state.nextSeq}, got ${msg.seq}).`));
				return;
			}
			state.nextSeq += 1;
			armWatchdog(BRIDGE_STALL_TIMEOUT_MS);

			// Serialise the writes. Appends must not interleave, and the ack must
			// only go back once the bytes are actually on disk — that ack is the
			// backpressure keeping the page's heap flat.
			state.writing = state.writing
				.then(async () => {
					if (state.cancelled || state.finished) return;
					await fs.appendFile(destPath, msg.b64, 'base64');
					// base64 -> bytes, accounting for padding.
					const b64len = String(msg.b64).length;
					const pad = (String(msg.b64).match(/=+$/) || [''])[0].length;
					state.received += (b64len * 3) / 4 - pad;
					if (state.total > 0 && state.received > state.total) {
						state.received = state.total;
					}
					injectJs(ackScript(id, msg.seq));
				})
				.catch((e) => fail(e));
			return;
		}

		if (msg.ev === 'done') {
			clearWatchdog();
			// Let every queued append finish before measuring the file.
			state.writing.then(succeed).catch(fail);
			return;
		}

		if (msg.ev === 'error') {
			fail(new Error(bridgeErrorMessage(msg)));
		}
	};

	active.set(id, { onMessage });
	notifyActivity();

	// ---- start -------------------------------------------------------------
	(async () => {
		try {
			if (state.total > BRIDGE_MAX_BYTES) {
				throw new Error('File is too large for in-page download.');
			}
			await fs.unlink(destPath).catch(() => {});
			await fs.createFile(destPath, '', 'utf8');

			emitStatus('downloading');
			startTicker();
			armWatchdog(BRIDGE_START_TIMEOUT_MS);
			injectJs(buildBridgeScript(id, url));
		} catch (e) {
			fail(e);
		}
	})();

	return {
		promise: runPromise,
		isPaused: () => state.paused,

		// The page drives the transfer, so there is nothing to suspend without a
		// second protocol message. Withholding acks would stall it, but that
		// trips the page's own ack timeout — so pause is deliberately a no-op
		// here rather than a lie.
		pause() {},
		resume() {},

		cancel() {
			if (state.cancelled || state.finished) return;
			state.cancelled = true;
			state.finished = true;
			cleanup();
			fs.unlink(destPath).catch(() => {});
			rejectRun(new Error('cancelled'));
		},
	};
}
