// ==========================================
// Segmented, multi-connection download engine.
//
// This is the piece that makes downloads feel instant. Instead of one HTTP
// stream, we probe the CDN for `Accept-Ranges` + `Content-Length`, split the
// file into N byte ranges and pull them **in parallel**, then merge the parts
// with a native file-to-file append (react-native-blob-util `encoding: 'uri'`),
// so merging never crosses the JS bridge.
//
// Everything happens on the device, straight from the CDN — no backend, no
// proxy, no server bandwidth.
//
// Resilience model
// ----------------
// react-native-blob-util cannot truly pause a request, so a "pause" cancels the
// in-flight chunk attempts and remembers how many bytes each chunk already
// banked. Resuming re-requests only the remainder as a fresh attempt file.
// Each chunk therefore owns an ordered list of attempt files that are
// concatenated at merge time. The same mechanism gives us free mid-chunk retry
// after a network blip.
// ==========================================
import ReactNativeBlobUtil from 'react-native-blob-util';

const fs = ReactNativeBlobUtil.fs;

// ---- tuning ----------------------------------------------------------------
export const DEFAULT_CONNECTIONS = 4;
/** Never create a chunk smaller than this — more sockets than this is churn. */
export const MIN_CHUNK_BYTES = 512 * 1024;
/** Below this size a single stream wins (setup cost > parallel gain). */
export const MIN_SPLIT_BYTES = 1.5 * 1024 * 1024;
/** Give up on a chunk after this many consecutive *fruitless* failures. */
const MAX_ATTEMPTS = 4;
/**
 * Absolute ceiling on attempts per chunk. Retries that recover partial bytes
 * don't count against MAX_ATTEMPTS (they made progress), so this is what stops
 * a CDN that hands back a few KB at a time from looping forever.
 */
const MAX_CHUNK_ATTEMPTS = 12;
/**
 * Ceiling on attempts across the whole transfer. Each attempt opens an HTTP/2
 * stream on a shared connection and leaves a part file behind, so an unbounded
 * retry storm costs both memory and disk.
 */
const MAX_TOTAL_ATTEMPTS = 40;
/** Speed sampling interval, also the UI refresh rate. */
const TICK_MS = 500;
/** Abort a probe that starts streaming the real body (CDN ignored our Range). */
const PROBE_ABORT_BYTES = 96 * 1024;

const PROBE_TIMEOUT_MS = 15000;
const CHUNK_TIMEOUT_MS = 60000;

/**
 * Hard cap on in-flight HTTP requests across the WHOLE app.
 *
 * OkHttp multiplexes concurrent requests to one host over a single HTTP/2
 * connection and gives each stream a 16 MB flow-control window. Bytes that
 * arrive before the app drains them sit in that stream's receive buffer, so
 * N open streams is up to N x 16 MB of Java heap — and Android caps the heap
 * at 256 MB, shared with a WebView that already has a video page loaded.
 *
 * Two queued downloads at 4 connections each is 8 streams, i.e. up to 128 MB
 * of receive buffers on their own. That is what the OutOfMemoryError in
 * Http2Stream.receiveData was: not one huge allocation, but many streams
 * buffering at once. This semaphore bounds it no matter how the queue and the
 * per-file connection count are configured.
 */
const MAX_CONCURRENT_REQUESTS = 3;

let inFlight = 0;
const waiting = [];

const acquireSlot = () =>
	new Promise((resolve) => {
		if (inFlight < MAX_CONCURRENT_REQUESTS) {
			inFlight += 1;
			resolve();
		} else {
			waiting.push(resolve);
		}
	});

const releaseSlot = () => {
	const next = waiting.shift();
	// Hand the slot straight to the next waiter rather than dropping the count,
	// so a burst can never briefly exceed the cap.
	if (next) next();
	else inFlight = Math.max(0, inFlight - 1);
};

/** Exposed for tests. */
export const _concurrency = () => ({ inFlight, waiting: waiting.length });

// ---- small helpers ---------------------------------------------------------

const lower = (obj = {}) => {
	const out = {};
	Object.keys(obj || {}).forEach((k) => {
		out[String(k).toLowerCase()] = obj[k];
	});
	return out;
};

/** Strip the `file://` scheme — RNBU works with bare paths. */
export const toPath = (uri = '') => String(uri).replace(/^file:\/\//, '');
/** Add the `file://` scheme — expo-media-library / expo-video want a URI. */
export const toUri = (path = '') =>
	String(path).startsWith('file://') ? String(path) : `file://${path}`;

/**
 * Delete a file or directory, best effort.
 *
 * Android's unlink is a recursive delete that throws if any child delete fails —
 * which happens when a just-cancelled native writer still holds a handle. One
 * retry after a short pause turns "the whole parts directory leaks forever" into
 * "it goes away".
 */
const safeUnlink = async (p, retries = 1) => {
	for (let i = 0; i <= retries; i += 1) {
		try {
			// eslint-disable-next-line no-await-in-loop
			if (!(await fs.exists(p))) return;
			// eslint-disable-next-line no-await-in-loop
			await fs.unlink(p);
			return;
		} catch (e) {
			if (i === retries) return;
			// eslint-disable-next-line no-await-in-loop
			await new Promise((r) => setTimeout(r, 400));
		}
	}
};

const sizeOf = async (p) => {
	try {
		const st = await fs.stat(p);
		return Number(st?.size) || 0;
	} catch (e) {
		return 0;
	}
};

const isCancelError = (e) =>
	/cancel/i.test(e?.message || '') || /cancel/i.test(String(e || ''));

/** `bytes 0-0/14421994` → 14421994 */
const totalFromContentRange = (v = '') => {
	const m = /\/\s*(\d+)\s*$/.exec(String(v));
	return m ? Number(m[1]) : 0;
};

/** `bytes 3605498-7210995/14421994` → 3605498 */
const startFromContentRange = (v = '') => {
	const m = /bytes\s+(\d+)-/i.exec(String(v));
	return m ? Number(m[1]) : null;
};

/**
 * Thrown when the CDN advertised range support but didn't honour it. Signals
 * run() to abandon the parallel plan and retry as one stream — retrying the
 * individual chunk would just get the same answer.
 */
class RangeUnsupportedError extends Error {}

const filenameFromDisposition = (v = '') => {
	const star = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(v);
	if (star) {
		try {
			return decodeURIComponent(star[1].replace(/^"|"$/g, ''));
		} catch (e) {}
	}
	const plain = /filename="?([^";]+)"?/i.exec(v);
	return plain ? plain[1] : null;
};

// ===========================================================================
// PROBE — how big is it, and can we range-request it?
// ===========================================================================

/**
 * Fetch that can never buffer a response in memory.
 *
 * react-native-blob-util picks its response mode from the config:
 *
 *     if ((options.fileCache || options.path != null) && !shouldTransformFile())
 *         responseType = FileStorage;    // streamed to disk, bounded memory
 *     else
 *         responseType = KeepInMemory;   // byte[] b = resp.body().bytes()
 *
 * KeepInMemory reads the whole body into a single array and then base64-encodes
 * it — roughly 2.3x the file size resident. A HEAD that a CDN answers with a
 * body (redirects and misconfigured edges both do this) is therefore enough to
 * OOM the app on a large video. Passing a path is the only thing that prevents
 * it, so every request here gets one, HEAD included.
 *
 * The progress guard is the second line of defence: if a response starts
 * streaming real content when we only wanted headers, it is cancelled early.
 */
async function guardedFetch(method, url, headers, path, abortAfterBytes = PROBE_ABORT_BYTES) {
	await acquireSlot();
	try {
		const task = ReactNativeBlobUtil.config({
			path,
			overwrite: true,
			timeout: PROBE_TIMEOUT_MS,
		}).fetch(method, url, headers);

		let aborted = false;
		task.progress({ count: -1, interval: 150 }, (received) => {
			if (!aborted && Number(received) > abortAfterBytes) {
				aborted = true;
				try {
					task.cancel();
				} catch (e) {}
			}
		});

		return await task;
	} finally {
		releaseSlot();
	}
}

/**
 * @returns {Promise<{size:number, acceptsRanges:boolean, mimeType:?string,
 *                    filename:?string, status:number}>}
 */
export async function probeRemote(url, headers = {}) {
	const empty = {
		size: 0,
		acceptsRanges: false,
		mimeType: null,
		filename: null,
		status: 0,
	};
	if (!url) return empty;

	// Random suffix: probes overlap (the sheet probes while the queue starts
	// jobs), and two sharing a path would unlink each other's file mid-read.
	const stem = `${fs.dirs.CacheDir}/vd_probe_${Date.now()}_${Math.random()
		.toString(36)
		.slice(2, 8)}`;

	// 1) HEAD — cheapest, and most media CDNs answer it correctly.
	try {
		const res = await guardedFetch('HEAD', url, headers, `${stem}_h`);
		const info = res.info() || {};
		const h = lower(info.headers);
		const status = Number(info.status) || 0;
		const size = Number(h['content-length']) || 0;

		if (status >= 200 && status < 400 && size > 0) {
			return {
				size,
				acceptsRanges: /bytes/i.test(h['accept-ranges'] || ''),
				mimeType: h['content-type'] || null,
				filename: filenameFromDisposition(h['content-disposition'] || ''),
				status,
			};
		}
	} catch (e) {
		// HEAD blocked — fall through to the ranged GET.
	} finally {
		await safeUnlink(`${stem}_h`);
	}

	// 2) Ranged GET of a single byte. A well-behaved CDN answers 206 with a
	//    Content-Range we can read the true size from. If it ignores the Range
	//    and starts streaming the whole file, the guard aborts it.
	try {
		const res = await guardedFetch(
			'GET',
			url,
			{ ...headers, Range: 'bytes=0-0' },
			`${stem}_g`,
		);
		const info = res.info() || {};
		const h = lower(info.headers);
		const status = Number(info.status) || 0;

		const ranged = status === 206;
		const size = ranged
			? totalFromContentRange(h['content-range'])
			: Number(h['content-length']) || 0;

		return {
			size,
			acceptsRanges: ranged,
			mimeType: h['content-type'] || null,
			filename: filenameFromDisposition(h['content-disposition'] || ''),
			status,
		};
	} catch (e) {
		return empty;
	} finally {
		await safeUnlink(`${stem}_g`);
	}
}

// ===========================================================================
// PLANNING
// ===========================================================================

/** Split [0, size) into at most `connections` contiguous ranges. */
export function planChunks(size, connections = DEFAULT_CONNECTIONS) {
	const n = Math.max(
		1,
		Math.min(connections, Math.floor(size / MIN_CHUNK_BYTES) || 1),
	);
	if (n <= 1) return [{ start: 0, end: size - 1 }];

	const per = Math.floor(size / n);
	const chunks = [];
	for (let i = 0; i < n; i += 1) {
		const start = i * per;
		const end = i === n - 1 ? size - 1 : start + per - 1;
		chunks.push({ start, end });
	}
	return chunks;
}

// ===========================================================================
// THE ENGINE
// ===========================================================================

/**
 * Start a segmented download.
 *
 * @param {object}   opts
 * @param {string}   opts.url          CDN url (direct, not proxied)
 * @param {object}  [opts.headers]     Referer / UA / Cookie for the CDN
 * @param {string}   opts.destPath     Final file path (bare, no `file://`)
 * @param {number}  [opts.connections]
 * @param {object}  [opts.probe]       Pre-computed probeRemote() result
 * @param {function}[opts.onProgress]  ({received,total,percent,speed,speeds,connections})
 * @param {function}[opts.onStatus]    ('probing'|'downloading'|'merging'|'paused'|…)
 *
 * @returns {{promise:Promise<{path:string,uri:string,size:number,connections:number}>,
 *            pause:function, resume:function, cancel:function, isPaused:function}}
 */
export function startSegmentedDownload({
	url,
	headers = {},
	destPath,
	connections = DEFAULT_CONNECTIONS,
	probe: presetProbe = null,
	onProgress,
	onStatus,
}) {
	const partsDir = `${fs.dirs.CacheDir}/vd_parts_${Date.now()}_${Math.random()
		.toString(36)
		.slice(2, 8)}`;

	const state = {
		cancelled: false,
		paused: false,
		finished: false,
		total: 0,
		attempts: 0, // across all chunks, bounded by MAX_TOTAL_ATTEMPTS
		chunks: /** @type {Array} */ ([]),
		// every worker parked on the pause gate registers a resolver here
		waiters: /** @type {Array<function>} */ ([]),
	};

	const releaseWaiters = () => {
		const parked = state.waiters;
		state.waiters = [];
		parked.forEach((resolve) => resolve());
	};

	const emitStatus = (s) => {
		try {
			onStatus && onStatus(s);
		} catch (e) {}
	};

	// ---- progress ticker ---------------------------------------------------
	let ticker = null;
	let lastTick = Date.now();
	let lastReceived = 0;

	const receivedNow = () =>
		state.chunks.reduce((sum, c) => sum + c.done + c.current, 0);

	const startTicker = () => {
		if (ticker) return;
		lastTick = Date.now();
		lastReceived = receivedNow();
		ticker = setInterval(() => {
			const now = Date.now();
			const dt = Math.max(1, now - lastTick) / 1000;
			const received = receivedNow();

			// per-connection speed — this is what drives the "2.40 MB/S + 1.06 MB/S"
			// readout in the reference app.
			const speeds = state.chunks.map((c) => {
				const got = c.done + c.current;
				const sp = Math.max(0, (got - c.lastBytes) / dt);
				c.lastBytes = got;
				return c.finished ? 0 : sp;
			});

			const speed = Math.max(0, (received - lastReceived) / dt);
			lastTick = now;
			lastReceived = received;

			try {
				onProgress &&
					onProgress({
						received,
						total: state.total,
						percent: state.total > 0 ? received / state.total : 0,
						speed,
						speeds,
						connections: state.chunks.length,
					});
			} catch (e) {}
		}, TICK_MS);
	};

	const stopTicker = () => {
		if (ticker) clearInterval(ticker);
		ticker = null;
	};

	// ---- pause gate --------------------------------------------------------
	const waitWhilePaused = async () => {
		while (state.paused && !state.cancelled) {
			// eslint-disable-next-line no-await-in-loop
			await new Promise((resolve) => {
				state.waiters.push(resolve);
			});
		}
	};

	/** Drop every part file from the current attempt (used before a retry). */
	const clearParts = async () => {
		const parts = state.chunks.flatMap((c) => c.parts.map((p) => p.path));
		state.chunks.forEach((c) => {
			c.parts = [];
			c.done = 0;
		});
		// Give cancelled native writers a moment to release their handles.
		await new Promise((r) => setTimeout(r, 300));
		await Promise.all(parts.map(safeUnlink));
	};

	const killChunkTasks = () => {
		state.chunks.forEach((c) => {
			const t = c.task;
			c.task = null;
			if (t) {
				try {
					t.cancel();
				} catch (e) {}
			}
		});
	};

	/**
	 * Record however many bytes actually reached disk for a failed attempt.
	 *
	 * The length we record is authoritative, not the file size: blob-util
	 * rejects the JS promise synchronously and only then tells native to stop,
	 * so the writer can still append after we measure. merge() trims each part
	 * back to the recorded length, which is what keeps a resume from
	 * duplicating bytes it has already banked.
	 *
	 * @returns {Promise<number>} bytes banked (0 if the attempt is unusable)
	 */
	const salvagePartial = async (c, attemptPath) => {
		await new Promise((r) => setTimeout(r, 250));
		const measured = await sizeOf(attemptPath);

		// Without Range we cannot ask for "the rest", so a partial file is
		// useless — the retry has to start over.
		if (!c.ranged || measured <= 0) {
			await safeUnlink(attemptPath);
			return 0;
		}

		const partial = Math.min(measured, c.length - c.done);
		if (partial <= 0) {
			await safeUnlink(attemptPath);
			return 0;
		}

		c.parts.push({ path: attemptPath, length: partial });
		c.done += partial;
		return partial;
	};

	// ---- one chunk ---------------------------------------------------------
	/**
	 * Pulls chunk `c` to completion, one attempt file at a time. Each attempt
	 * asks only for the bytes still missing, so a cancel/retry never re-downloads
	 * what we already banked.
	 *
	 * Every part is recorded as `{path, length}`. The length is authoritative —
	 * see the pause handling below for why the file on disk cannot be trusted.
	 */
	const runChunk = async (c) => {
		let failures = 0;

		while (!state.cancelled && !c.finished) {
			// eslint-disable-next-line no-await-in-loop
			await waitWhilePaused();
			if (state.cancelled) return;

			const remaining = c.length - c.done;
			if (remaining <= 0) {
				c.finished = true;
				return;
			}

			if (c.attempts >= MAX_CHUNK_ATTEMPTS || state.attempts >= MAX_TOTAL_ATTEMPTS) {
				throw new Error(
					`chunk ${c.index}: gave up after ${c.attempts} attempts ` +
						`(${c.done}/${c.length} bytes)`,
				);
			}
			state.attempts += 1;

			const attemptPath = `${partsDir}/p${c.index}_${c.attempts}`;
			const expectedStart = c.start + c.done;
			c.attempts += 1;
			c.current = 0;

			const reqHeaders = { ...headers };
			if (c.ranged) {
				reqHeaders.Range = `bytes=${expectedStart}-${c.end}`;
			}

			// Take a slot BEFORE opening the stream, and only after clearing the
			// pause gate above — a worker parked on pause must not sit on a slot
			// the other chunks need.
			// eslint-disable-next-line no-await-in-loop
			await acquireSlot();
			if (state.cancelled) {
				releaseSlot();
				return;
			}

			let task;
			let slotHeld = true;
			const dropSlot = () => {
				if (slotHeld) {
					slotHeld = false;
					releaseSlot();
				}
			};

			try {
				task = ReactNativeBlobUtil.config({
					path: attemptPath,
					overwrite: true,
					timeout: CHUNK_TIMEOUT_MS,
				}).fetch('GET', url, reqHeaders);

				c.task = task;
				task.progress({ count: -1, interval: 250 }, (received) => {
					c.current = Number(received) || 0;
				});

				// eslint-disable-next-line no-await-in-loop
				const res = await task;
				c.task = null;
				// The stream is closed — hand the slot on before doing any file
				// work, so a waiting chunk isn't blocked behind our bookkeeping.
				dropSlot();

				const info = res.info() || {};
				const status = Number(info.status) || 0;
				const h = lower(info.headers);
				// eslint-disable-next-line no-await-in-loop
				const got = await sizeOf(attemptPath);

				if (got <= 0) {
					// eslint-disable-next-line no-await-in-loop
					await safeUnlink(attemptPath);
					throw new Error(`chunk ${c.index}: empty body (HTTP ${status})`);
				}

				if (c.ranged) {
					// A 200 to a ranged request means the CDN ignored Range and is
					// sending the whole file. We cannot assemble a file from N copies of
					// itself, so abandon the parallel plan and let run() retry as a
					// single stream. (Continuing would silently drop the other chunks.)
					if (status !== 206) {
						// eslint-disable-next-line no-await-in-loop
						await safeUnlink(attemptPath);
						throw new RangeUnsupportedError(
							`chunk ${c.index}: expected 206, got ${status}`,
						);
					}

					// Trust Content-Range over our own bookkeeping: a CDN that clamps or
					// shifts the window would otherwise misassemble the file silently.
					const actualStart = startFromContentRange(h['content-range']);
					if (actualStart != null && actualStart !== expectedStart) {
						// eslint-disable-next-line no-await-in-loop
						await safeUnlink(attemptPath);
						throw new RangeUnsupportedError(
							`chunk ${c.index}: asked for ${expectedStart}, served ${actualStart}`,
						);
					}
				} else if (status !== 200) {
					// eslint-disable-next-line no-await-in-loop
					await safeUnlink(attemptPath);
					throw new Error(`chunk ${c.index}: HTTP ${status}`);
				}

				// Never take more than this chunk owns — a CDN that over-serves the
				// tail would otherwise overlap the next chunk.
				const usable = c.ranged ? Math.min(got, c.length - c.done) : got;
				c.parts.push({ path: attemptPath, length: usable });
				c.done += usable;
				c.current = 0;
				failures = 0;

				// An un-ranged chunk is the whole file: one clean 200 finishes it. (Its
				// `length` is Infinity when the probe couldn't size the file, so the
				// byte comparison below would never terminate.)
				if (!c.ranged || c.done >= c.length) {
					c.finished = true;
					return;
				}
				// short read — loop and ask for the rest
			} catch (e) {
				c.task = null;
				c.current = 0;
				dropSlot();

				if (state.cancelled) return;
				if (e instanceof RangeUnsupportedError) throw e; // not retryable

				// Bank whatever landed on disk before deciding what to do.
				//
				// This matters for far more than pause. A CDN that closes the
				// connection early makes react-native-blob-util reject with
				// "Download interrupted." (it requires bytesDownloaded ===
				// contentLength exactly). Discarding the partial file there meant
				// every retry restarted from byte zero, so four attempts later we
				// gave up having made no progress at all — a flaky CDN looked like
				// a hard failure. Salvaging turns it into a slower download.
				// eslint-disable-next-line no-await-in-loop
				const salvaged = await salvagePartial(c, attemptPath);

				// A pause cancels in-flight tasks; that is not a failure.
				if (state.paused || isCancelError(e)) continue;

				if (salvaged > 0) {
					// Forward progress was made, so this attempt was not wasted.
					// The hard ceiling above still bounds a CDN that dribbles.
					// eslint-disable-next-line no-continue
					continue;
				}

				failures += 1;
				if (failures >= MAX_ATTEMPTS) throw e;
				// eslint-disable-next-line no-await-in-loop
				await new Promise((r) => setTimeout(r, 400 * failures));
			} finally {
				// Backstop: every exit from this block must give the slot back, or
				// the remaining chunks deadlock waiting on it.
				dropSlot();
			}
		}
	};

	// ---- merge -------------------------------------------------------------
	const merge = async () => {
		emitStatus('merging');
		await safeUnlink(destPath);
		await fs.createFile(destPath, '', 'utf8');

		const ordered = [...state.chunks].sort((a, b) => a.index - b.index);
		for (const c of ordered) {
			for (const part of c.parts) {
				// eslint-disable-next-line no-await-in-loop
				const onDisk = await sizeOf(part.path);
				let src = part.path;

				// The file grew past what we counted (a cancelled request that kept
				// writing). Trim to the recorded length so the resumed part does not
				// overlap it.
				if (onDisk > part.length) {
					const trimmed = `${part.path}_t`;
					// eslint-disable-next-line no-await-in-loop
					await fs.slice(part.path, trimmed, 0, part.length);
					src = trimmed;
				}

				// `encoding: 'uri'` is a native stream copy — no bridge, no base64.
				// eslint-disable-next-line no-await-in-loop
				await fs.appendFile(destPath, src, 'uri');
			}
		}

		const size = await sizeOf(destPath);

		// Last line of defence: if the assembled file doesn't match what the CDN
		// told us to expect, it is corrupt. Better to fail loudly than to save a
		// video that plays halfway and then breaks.
		if (state.total > 0 && size !== state.total) {
			throw new Error(
				`Assembled file is ${size} bytes but ${state.total} were expected.`,
			);
		}
		return size;
	};

	// ---- orchestration -----------------------------------------------------

	/** One full attempt at the transfer, either split or single-stream. */
	const attempt = async (info, splittable) => {
		const plan = splittable
			? planChunks(state.total, connections)
			: [{ start: 0, end: Math.max(0, state.total - 1) }];

		state.chunks = plan.map((p, index) => ({
			index,
			start: p.start,
			end: p.end,
			length: splittable ? p.end - p.start + 1 : state.total || Infinity,
			ranged: splittable,
			done: 0,
			current: 0,
			lastBytes: 0,
			attempts: 0,
			parts: [],
			finished: false,
			task: null,
		}));

		emitStatus('downloading');
		startTicker();
		try {
			await Promise.all(state.chunks.map(runChunk));
		} finally {
			stopTicker();
		}

		if (state.cancelled) throw new Error('cancelled');
		return merge();
	};

	const run = async () => {
		await fs.mkdir(partsDir).catch(() => {});

		emitStatus('probing');
		const info = presetProbe || (await probeRemote(url, headers));
		if (state.cancelled) throw new Error('cancelled');

		state.total = info.size || 0;

		const splittable =
			info.acceptsRanges && state.total >= MIN_SPLIT_BYTES && connections > 1;

		let size;
		try {
			size = await attempt(info, splittable);
		} catch (e) {
			if (state.cancelled || !splittable) throw e;

			// The parallel plan failed. Two known causes, one recovery:
			//   * the CDN lied about Accept-Ranges (RangeUnsupportedError)
			//   * it throttles or drops concurrent range requests, which shows up
			//     as repeated truncation ("Download interrupted.")
			// Either way a single stream frequently succeeds where four did not,
			// so it is worth one slower attempt before reporting failure.
			emitStatus('retrying');
			killChunkTasks();
			await clearParts();
			// Fresh budget: this is a different strategy, and a single stream can
			// only ever burn MAX_CHUNK_ATTEMPTS on its own.
			state.attempts = 0;
			size = await attempt(info, false);
		}

		await safeUnlink(partsDir);
		state.finished = true;

		// Final 100% frame so the UI never sticks at 99%.
		try {
			onProgress &&
				onProgress({
					received: size,
					total: size,
					percent: 1,
					speed: 0,
					speeds: state.chunks.map(() => 0),
					connections: state.chunks.length,
				});
		} catch (e) {}

		emitStatus('done');
		return {
			path: destPath,
			uri: toUri(destPath),
			size,
			connections: state.chunks.length,
			mimeType: info.mimeType || null,
		};
	};

	const promise = run().catch(async (e) => {
		state.finished = true;
		stopTicker();
		// Leave nothing behind: parts live in the cache, but a half-merged file
		// would sit in DocumentDir forever.
		await safeUnlink(partsDir);
		await safeUnlink(destPath);
		throw e;
	});

	return {
		promise,
		isPaused: () => state.paused,
		pause() {
			if (state.paused || state.cancelled || state.finished) return;
			state.paused = true;
			killChunkTasks();
			stopTicker();
			emitStatus('paused');
		},
		resume() {
			// `finished` guards the window where run() has already stopped the
			// ticker: restarting it there would leave an interval nothing can clear.
			if (!state.paused || state.cancelled || state.finished) return;
			state.paused = false;
			releaseWaiters();
			startTicker();
			emitStatus('downloading');
		},
		cancel() {
			if (state.cancelled) return;
			state.cancelled = true;
			state.paused = false;
			releaseWaiters();
			killChunkTasks();
			stopTicker();
			emitStatus('cancelled');
			// Deferred: native writers are still closing their files, and unlinking
			// a directory mid-write throws and leaves the whole tree behind.
			setTimeout(() => {
				safeUnlink(partsDir);
				safeUnlink(destPath);
			}, 600);
		},
	};
}

// ===========================================================================
// SEGMENT MODE — HLS / DASH
// ===========================================================================

/**
 * Download a segmented stream and join it into one file.
 *
 * Where {@link startSegmentedDownload} splits a single file into byte ranges
 * for speed, this one assembles a file that does not exist on the server at
 * all: HLS and DASH publish an ordered list of segments, and the video only
 * exists once they are concatenated. For fMP4 (an `#EXT-X-MAP` init segment
 * followed by media segments) that concatenation IS a valid MP4 — no muxing,
 * no transcoding, no native code.
 *
 * Two things differ from range mode and both matter:
 *
 *   * There is no known total size. The caller is given segment counts, and
 *     the assembled-size check is skipped — there is nothing to check against.
 *     Reporting a byte percentage here would be inventing a number, which is
 *     how segment downloaders end up "finishing" at 80%.
 *   * Order is absolute. A byte range can be re-fetched at will; a segment
 *     written out of order silently corrupts the file, so parts are appended
 *     strictly by index regardless of the order they arrive in.
 *
 * @param {object}   opts
 * @param {string[]} opts.urls        init segment first, then media segments
 * @param {object}  [opts.headers]
 * @param {string}   opts.destPath
 * @param {number}  [opts.connections] segments fetched at once
 * @param {function}[opts.onProgress]  ({received,segmentsDone,segmentsTotal,percent,speed})
 * @param {function}[opts.onStatus]
 */
export function startSegmentDownload({
	urls = [],
	headers = {},
	destPath,
	connections = DEFAULT_CONNECTIONS,
	onProgress,
	onStatus,
}) {
	const partsDir = `${fs.dirs.CacheDir}/vd_seg_${Date.now()}_${Math.random()
		.toString(36)
		.slice(2, 8)}`;

	const total = urls.length;
	const parts = new Array(total).fill(null); // index -> {path, length}
	const live = new Map(); // index -> task, for cancellation

	const state = {
		cancelled: false,
		paused: false,
		finished: false,
		received: 0,
		done: 0,
		waiters: [],
	};

	const emitStatus = (s) => {
		try {
			onStatus && onStatus(s);
		} catch (e) {}
	};

	const releaseWaiters = () => {
		const parked = state.waiters;
		state.waiters = [];
		parked.forEach((r) => r());
	};

	const waitWhilePaused = async () => {
		while (state.paused && !state.cancelled) {
			// eslint-disable-next-line no-await-in-loop
			await new Promise((resolve) => state.waiters.push(resolve));
		}
	};

	const killTasks = () => {
		live.forEach((t) => {
			try {
				t.cancel();
			} catch (e) {}
		});
		live.clear();
	};

	// ---- progress ticker ---------------------------------------------------
	let ticker = null;
	let lastTick = Date.now();
	let lastReceived = 0;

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
			try {
				onProgress &&
					onProgress({
						received: state.received,
						total: 0, // genuinely unknown until every segment lands
						percent: total > 0 ? state.done / total : 0,
						segmentsDone: state.done,
						segmentsTotal: total,
						speed,
						speeds: [speed],
						connections,
					});
			} catch (e) {}
		}, TICK_MS);
	};

	const stopTicker = () => {
		if (ticker) clearInterval(ticker);
		ticker = null;
	};

	// ---- one segment -------------------------------------------------------
	const fetchSegment = async (index) => {
		const url = urls[index];
		const path = `${partsDir}/s${String(index).padStart(5, '0')}`;
		let failures = 0;

		while (!state.cancelled) {
			// eslint-disable-next-line no-await-in-loop
			await waitWhilePaused();
			if (state.cancelled) return;

			// eslint-disable-next-line no-await-in-loop
			await acquireSlot();
			if (state.cancelled) {
				releaseSlot();
				return;
			}

			let slotHeld = true;
			const dropSlot = () => {
				if (slotHeld) {
					slotHeld = false;
					releaseSlot();
				}
			};

			let before = 0;
			try {
				const task = ReactNativeBlobUtil.config({
					path,
					overwrite: true,
					timeout: CHUNK_TIMEOUT_MS,
				}).fetch('GET', url, headers);

				live.set(index, task);
				task.progress({ count: -1, interval: 250 }, (received) => {
					const n = Number(received) || 0;
					state.received += n - before;
					before = n;
				});

				// eslint-disable-next-line no-await-in-loop
				const res = await task;
				live.delete(index);
				dropSlot();

				const status = Number(res.info()?.status) || 0;
				// eslint-disable-next-line no-await-in-loop
				const got = await sizeOf(path);
				if (status !== 200 && status !== 206) {
					throw new Error(`segment ${index}: HTTP ${status}`);
				}
				if (got <= 0) throw new Error(`segment ${index}: empty`);

				parts[index] = { path, length: got };
				state.done += 1;
				return;
			} catch (e) {
				live.delete(index);
				dropSlot();
				// Roll back this attempt's contribution; the retry re-counts it.
				state.received -= before;
				if (state.cancelled) return;
				if (state.paused || isCancelError(e)) {
					// eslint-disable-next-line no-continue
					continue;
				}

				failures += 1;
				if (failures >= MAX_ATTEMPTS) throw e;
				// eslint-disable-next-line no-await-in-loop
				await new Promise((r) => setTimeout(r, 400 * failures));
			}
		}
	};

	// ---- worker pool -------------------------------------------------------
	const runPool = async () => {
		let next = 0;
		const take = async () => {
			while (!state.cancelled) {
				const index = next;
				next += 1;
				if (index >= total) return;
				// eslint-disable-next-line no-await-in-loop
				await fetchSegment(index);
			}
		};
		const workers = Array.from(
			{ length: Math.max(1, Math.min(connections, total)) },
			take,
		);
		await Promise.all(workers);
	};

	// ---- join --------------------------------------------------------------
	const join = async () => {
		emitStatus('merging');
		await safeUnlink(destPath);
		await fs.createFile(destPath, '', 'utf8');

		// Strictly by index. Segments finish out of order under a worker pool,
		// and appending in completion order would produce an unplayable file.
		for (let i = 0; i < total; i += 1) {
			const part = parts[i];
			if (!part) throw new Error(`segment ${i} is missing`);
			// eslint-disable-next-line no-await-in-loop
			await fs.appendFile(destPath, part.path, 'uri');
		}
		return sizeOf(destPath);
	};

	const run = async () => {
		if (!total) throw new Error('No segments to download.');
		await fs.mkdir(partsDir).catch(() => {});

		emitStatus('downloading');
		startTicker();
		try {
			await runPool();
		} finally {
			stopTicker();
		}
		if (state.cancelled) throw new Error('cancelled');

		const size = await join();
		await safeUnlink(partsDir);
		state.finished = true;

		if (!size) throw new Error('The assembled stream was empty.');

		try {
			onProgress &&
				onProgress({
					received: size,
					total: size,
					percent: 1,
					segmentsDone: total,
					segmentsTotal: total,
					speed: 0,
					speeds: [],
					connections,
				});
		} catch (e) {}

		emitStatus('done');
		return { path: destPath, uri: toUri(destPath), size, connections, segments: total };
	};

	const promise = run().catch(async (e) => {
		state.finished = true;
		stopTicker();
		await safeUnlink(partsDir);
		await safeUnlink(destPath);
		throw e;
	});

	return {
		promise,
		isPaused: () => state.paused,
		pause() {
			if (state.paused || state.cancelled || state.finished) return;
			state.paused = true;
			killTasks();
			stopTicker();
			emitStatus('paused');
		},
		resume() {
			if (!state.paused || state.cancelled || state.finished) return;
			state.paused = false;
			releaseWaiters();
			startTicker();
			emitStatus('downloading');
		},
		cancel() {
			if (state.cancelled) return;
			state.cancelled = true;
			state.paused = false;
			releaseWaiters();
			killTasks();
			stopTicker();
			emitStatus('cancelled');
			setTimeout(() => {
				safeUnlink(partsDir);
				safeUnlink(destPath);
			}, 600);
		},
	};
}

/**
 * Read a manifest as text.
 *
 * Still path-backed — see guardedFetch — because a manifest url can redirect to
 * something much larger than a playlist, and RNBU would buffer that in memory.
 */
export async function fetchManifestText(url, headers = {}) {
	const path = `${fs.dirs.CacheDir}/vd_mf_${Date.now()}_${Math.random()
		.toString(36)
		.slice(2, 8)}`;
	try {
		// 4 MB ceiling: playlists are kilobytes, so anything larger is not one.
		await guardedFetch('GET', url, headers, path, 4 * 1024 * 1024);
		return await fs.readFile(path, 'utf8');
	} finally {
		await safeUnlink(path);
	}
}
