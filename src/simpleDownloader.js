// ==========================================
// Single-stream downloader — the known-good path.
//
// This is deliberately the boring option. It uses expo-file-system's
// DownloadResumable, which is what this app shipped with before the parallel
// engine existed and what is known to work on-device: it streams straight to
// disk through Expo's own native code, holds no response in memory, and opens
// exactly one connection.
//
// The parallel byte-range engine in downloader.js is still there and still
// tested, parked behind ENABLE_PARALLEL_ENGINE. It is faster, but it kept the
// app near the 256 MB Java heap ceiling while a WebView was also resident, and
// a working download beats a fast crash.
//
// It exposes the same controller shape as the parallel engine, so the download
// manager doesn't care which one it is driving:
//     { promise, pause(), resume(), cancel(), isPaused() }
// ==========================================
import {
	createDownloadResumable,
	getInfoAsync,
	deleteAsync,
} from 'expo-file-system/legacy';

import { toUri, toPath } from './downloader';

/** Speed sampling interval, also the UI refresh rate. */
const TICK_MS = 500;

/**
 * @param {object}   opts
 * @param {string}   opts.url
 * @param {object}  [opts.headers]
 * @param {string}   opts.destPath   bare path; converted to a file:// uri here
 * @param {object}  [opts.probe]     pre-computed probeRemote() result, for the
 *                                   size label before the first progress event
 * @param {function}[opts.onProgress]
 * @param {function}[opts.onStatus]
 */
export function startSimpleDownload({
	url,
	headers = {},
	destPath,
	probe = null,
	onProgress,
	onStatus,
}) {
	const fileUri = toUri(destPath);

	const state = {
		cancelled: false,
		paused: false,
		finished: false,
		received: 0,
		total: probe?.size || 0,
	};

	let task = null;

	const emitStatus = (s) => {
		try {
			onStatus && onStatus(s);
		} catch (e) {}
	};

	// ---- progress ticker ---------------------------------------------------
	// expo reports bytes, not rate, so speed is derived here on a fixed tick.
	let ticker = null;
	let lastTick = Date.now();
	let lastReceived = 0;

	const emit = (speed) => {
		try {
			onProgress &&
				onProgress({
					received: state.received,
					total: state.total,
					percent: state.total > 0 ? state.received / state.total : 0,
					speed,
					// One connection, so one entry. The Progress tab renders this as a
					// single rate rather than the "a + b" split of the parallel engine.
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

	// ---- run ---------------------------------------------------------------
	const run = async () => {
		// A leftover file from a previous attempt would be appended to, not
		// replaced, and the result would be a corrupt double-length video.
		try {
			const existing = await getInfoAsync(fileUri);
			if (existing.exists) await deleteAsync(fileUri, { idempotent: true });
		} catch (e) {}

		emitStatus('downloading');
		startTicker();

		task = createDownloadResumable(
			url,
			fileUri,
			{ headers },
			({ totalBytesWritten, totalBytesExpectedToWrite }) => {
				state.received = totalBytesWritten || 0;
				// Some CDNs omit Content-Length; expo reports -1 there. Keep the
				// probe's figure in that case rather than overwriting it with junk.
				if (totalBytesExpectedToWrite > 0) {
					state.total = totalBytesExpectedToWrite;
				}
			},
		);

		let result;
		try {
			result = await task.downloadAsync();
		} finally {
			stopTicker();
		}

		if (state.cancelled) throw new Error('cancelled');
		if (!result?.uri) throw new Error('The download did not produce a file.');

		const info = await getInfoAsync(result.uri, { size: true });
		const size = Number(info?.size) || 0;
		if (!info?.exists || size <= 0) {
			throw new Error('The downloaded file was empty.');
		}

		// Only meaningful when the server told us a size up front.
		if (state.total > 0 && size < state.total * 0.98) {
			throw new Error(
				`Download stopped early: ${size} of ${state.total} bytes.`,
			);
		}

		state.finished = true;
		state.received = size;
		state.total = size;
		emit(0); // final 100% frame so the bar never sticks at 99%

		emitStatus('done');
		return {
			path: toPath(result.uri),
			uri: result.uri,
			size,
			connections: 1,
			mimeType: probe?.mimeType || null,
		};
	};

	const promise = run().catch(async (e) => {
		state.finished = true;
		stopTicker();
		try {
			await deleteAsync(fileUri, { idempotent: true });
		} catch (err) {}
		throw e;
	});

	return {
		promise,
		isPaused: () => state.paused,

		pause() {
			if (state.paused || state.cancelled || state.finished || !task) return;
			state.paused = true;
			stopTicker();
			emitStatus('paused');
			// Fire and forget: pauseAsync resolves with resume data we don't need,
			// because the task object itself carries the state.
			task.pauseAsync().catch(() => {});
		},

		resume() {
			if (!state.paused || state.cancelled || state.finished || !task) return;
			state.paused = false;
			startTicker();
			emitStatus('downloading');
			task.resumeAsync().catch(() => {});
		},

		cancel() {
			if (state.cancelled) return;
			state.cancelled = true;
			state.paused = false;
			stopTicker();
			emitStatus('cancelled');
			if (task) task.cancelAsync().catch(() => {});
			deleteAsync(fileUri, { idempotent: true }).catch(() => {});
		},
	};
}
