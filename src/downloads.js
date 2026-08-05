// ==========================================
// Download manager: the queue behind the Progress tab.
//
// Owns every in-flight job, drives the segmented engine, and saves finished
// files to the gallery. Screens only read state and fire intents — no screen
// ever touches the downloader directly, so a download survives tab switches and
// sheet dismissals.
// ==========================================
import React, {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useReducer,
	useRef,
} from 'react';
import ReactNativeBlobUtil from 'react-native-blob-util';
import * as MediaLibrary from 'expo-media-library';

import {
	APP_NAME,
	MAX_PARALLEL_DOWNLOADS,
	DOWNLOAD_CONNECTIONS,
	ENABLE_SEGMENT_STREAMS,
	ENABLE_PARALLEL_ENGINE,
	ENABLE_WEBVIEW_BRIDGE,
} from './constants';
import { startSimpleDownload } from './simpleDownloader';
import { localThumbnail } from './thumbnails';
import { startBridgeDownload, getBridgeInjector } from './bridgeDownloader';
import {
	startSegmentedDownload,
	startSegmentDownload,
	fetchManifestText,
	probeRemote,
	toUri,
} from './downloader';
import { resolveManifest, UnsupportedManifestError } from './manifest';
import { extFor, safeName, humanSize } from './utils';

const fs = ReactNativeBlobUtil.fs;

export const JOB = {
	QUEUED: 'queued',
	PROBING: 'probing',
	DOWNLOADING: 'downloading',
	PAUSED: 'paused',
	MERGING: 'merging',
	SAVING: 'saving',
	DONE: 'done',
	ERROR: 'error',
	CANCELLED: 'cancelled',
};

/**
 * Turn a native error into something a person can act on.
 *
 * react-native-blob-util surfaces raw JVM exceptions ("ReactNativeBlobUtil
 * request error: java.lang.IllegalStateException: …"), which tell the user
 * nothing and get truncated in a card anyway. The original text is kept on the
 * job as `rawError` for debugging.
 */
export function friendlyError(e) {
	const raw = String(e?.message || e || '');

	if (/trust manager/i.test(raw)) {
		return 'Secure connection failed. Please report this — it is a bug, not your network.';
	}
	if (/timeout|timed out/i.test(raw)) {
		return 'The server stopped responding. Check your connection and retry.';
	}
	if (/ENOENT|ENOSPC|no space/i.test(raw)) {
		return 'Not enough storage space to save this video.';
	}
	if (/403|forbidden/i.test(raw)) {
		return 'The link expired. Reopen the page and try again.';
	}
	if (/404|not found/i.test(raw)) {
		return 'This video is no longer available at that address.';
	}
	if (/Assembled file/i.test(raw)) {
		return 'The download arrived incomplete. Retry to start over.';
	}
	// manifest.js already phrases these for a person; pass them straight through.
	if (/needs a muxer|needs conversion|No segments|No variants|No playable/i.test(raw)) {
		return raw;
	}
	if (/OutOfMemory|OOM/i.test(raw)) {
		return 'Ran out of memory on this file. Please report it — the app should stream to disk, never hold a video in memory.';
	}
	if (/interrupted|gave up after/i.test(raw)) {
		return 'The source kept dropping the connection. Retry, or lower Download connections to 1 in Settings.';
	}
	if (/Unable to resolve host|ECONNREFUSED|network/i.test(raw)) {
		return 'No connection. Check your network and retry.';
	}
	// Strip the JVM/native prefix so at least the tail is readable.
	const cleaned = raw
		.replace(/^ReactNativeBlobUtil request error:\s*/i, '')
		.replace(/^java\.lang\.\w+:\s*/i, '');
	return cleaned.slice(0, 120) || 'Download failed';
}

/** Below this, a "download" is an error page or an auth redirect, not a video. */
const MIN_PLAUSIBLE_BYTES = 10000;

/**
 * Did this attempt produce something that could actually be a video?
 *
 * When the probe gave us a size we hold the result to it, because a CDN that
 * advertises 2.42 MB and delivers 502 bytes has not produced a short video —
 * it has produced an error.
 */
export function plausibleResult(result, probe) {
	const size = Number(result?.size) || 0;
	if (size < MIN_PLAUSIBLE_BYTES) return false;
	const expected = Number(probe?.size) || 0;
	if (expected > 0 && size < expected * 0.98) return false;
	return true;
}

export function smallResultMessage(result, probe) {
	const size = Number(result?.size) || 0;
	const expected = Number(probe?.size) || 0;
	if (expected > 0 && size >= MIN_PLAUSIBLE_BYTES) {
		return `Download stopped early: ${size} of ${expected} bytes.`;
	}
	// Naming the byte count matters: a few hundred bytes is an error page the
	// CDN served with a 200, not a corrupt video, and the number says which.
	return (
		`The source returned ${size} bytes instead of a video. ` +
		'The link may have expired — reopen the page and try again.'
	);
}

/**
 * Run each engine in turn until one produces a plausible file.
 *
 * A user cancellation stops the chain immediately — trying the next client
 * after someone taps cancel would be obviously wrong.
 */
export async function runEngines(engines, job, probe, patch, controllers) {
	let lastError = null;

	for (const engine of engines) {
		const controller = engine.make();
		controllers.current.set(job.id, controller);

		try {
			// eslint-disable-next-line no-await-in-loop
			const result = await controller.promise;
			controllers.current.delete(job.id);

			if (plausibleResult(result, probe)) {
				patch(job.id, { engine: engine.name });
				return result;
			}
			lastError = new Error(smallResultMessage(result, probe));
		} catch (e) {
			controllers.current.delete(job.id);
			if (/cancel/i.test(e?.message || '')) throw e;
			lastError = e;
		}
	}

	throw lastError || new Error('Download failed.');
}

export const isActive = (s) =>
	s === JOB.QUEUED ||
	s === JOB.PROBING ||
	s === JOB.DOWNLOADING ||
	s === JOB.PAUSED ||
	s === JOB.MERGING ||
	s === JOB.SAVING;

// ---------------------------------------------------------------------------

const reducer = (state, action) => {
	switch (action.type) {
		case 'add':
			return [action.job, ...state];
		case 'patch':
			return state.map((j) =>
				j.id === action.id ? { ...j, ...action.patch } : j,
			);
		case 'remove':
			return state.filter((j) => j.id !== action.id);
		case 'clearFinished':
			return state.filter((j) => isActive(j.status));
		default:
			return state;
	}
};

const DownloadsContext = createContext(null);

export function useDownloads() {
	const ctx = useContext(DownloadsContext);
	if (!ctx) throw new Error('useDownloads must be used inside <DownloadsProvider>');
	return ctx;
}

/**
 * @param {object}   props
 * @param {function} props.onComplete  called with the finished gallery item
 */
export function DownloadsProvider({ children, onComplete }) {
	const [jobs, dispatch] = useReducer(reducer, []);

	const controllers = useRef(new Map()); // id -> engine controller
	const jobsRef = useRef([]);
	const onCompleteRef = useRef(onComplete);
	const pumping = useRef(false);
	// Ids handed to runJob. The scheduler reads `jobs`, which lags the dispatch
	// that starts a job by a render, so without this a second pump in that gap
	// could start the same job twice.
	const started = useRef(new Set());

	useEffect(() => {
		jobsRef.current = jobs;
	}, [jobs]);
	useEffect(() => {
		onCompleteRef.current = onComplete;
	}, [onComplete]);

	const patch = useCallback((id, p) => dispatch({ type: 'patch', id, patch: p }), []);

	// ---- persist a finished file into the OS gallery ----------------------
	/**
	 * Publish a finished download to the system gallery.
	 *
	 * Deliberately does NOT move the asset into an app album.
	 * `addAssetsToAlbumAsync(assets, album, false)` means *move*, and on
	 * Android 11+ moving an asset in MediaStore needs a write request — that is
	 * the "Allow Video Downloader to modify this video?" prompt users were
	 * getting on every single download. The move also relocates the file, so the
	 * uri captured beforehand went stale and the player opened on black.
	 *
	 * createAssetAsync alone puts the video in the gallery with no prompt and a
	 * uri that stays valid. The Finished tab already provides the grouping an
	 * album would have given us.
	 */
	const saveToGallery = useCallback(async (job, result) => {
		const localUri = toUri(result.path);
		try {
			const asset = await MediaLibrary.createAssetAsync(localUri);
			return asset?.uri || localUri;
		} catch (e) {
			// Permission revoked mid-flight, or no gallery access. The file is
			// still on disk and playable from our own library, so not fatal.
			return localUri;
		}
	}, []);

	// ---- run one job ------------------------------------------------------
	const runJob = useCallback(
		async (job) => {
			patch(job.id, { status: JOB.PROBING, error: null });

			try {
				const onStatus = (s) => {
					if (s === 'merging') patch(job.id, { status: JOB.MERGING });
					else if (s === 'paused') patch(job.id, { status: JOB.PAUSED });
					else if (s === 'downloading') patch(job.id, { status: JOB.DOWNLOADING });
				};

				let controller;
				let result = null;

				if (job.isManifest) {
					// HLS / DASH: there is no file to probe or range-request. Read the
					// manifest, then fetch and join the segment list.
					const plan = await resolveManifest(job.url, (u) =>
						fetchManifestText(u, job.headers),
					);

					patch(job.id, {
						status: JOB.DOWNLOADING,
						segmentsTotal: plan.count,
						sizeLabel: null,
					});

					controller = startSegmentDownload({
						urls: plan.urls,
						headers: job.headers,
						destPath: job.destPath,
						connections: job.connections,
						onProgress: ({ received, percent, speed, segmentsDone, segmentsTotal }) =>
							patch(job.id, {
								received,
								// Deliberately 0: the byte total is unknowable until the last
								// segment lands, and inventing one is how segment downloads
								// end up "finishing" at 80%.
								total: 0,
								percent,
								speed,
								speeds: [speed],
								segmentsDone,
								segmentsTotal,
							}),
						onStatus,
					});
				} else {
					// The probe is for the size label and nothing else now, so a CDN
					// that refuses HEAD must not stop the download.
					let info = { size: 0, acceptsRanges: false, mimeType: null };
					try {
						info = await probeRemote(job.url, job.headers);
					} catch (e) {
						// non-fatal
					}

					// A CDN that reports a tiny body is almost always an error page or
					// an expired signed url — fail fast rather than saving a 2 KB
					// "video".
					if (info.size > 0 && info.size < 10000) {
						throw new Error('Link expired — reopen the page and try again.');
					}

					patch(job.id, {
						total: info.size || 0,
						sizeLabel: humanSize(info.size) || null,
						status: JOB.DOWNLOADING,
					});

					const onProgress = ({
						received,
						total,
						percent,
						speed,
						speeds,
						connections,
					}) =>
						patch(job.id, {
							received,
							total: total || 0,
							percent,
							speed,
							speeds,
							connections,
							sizeLabel: humanSize(total) || null,
						});

					// Two HTTP clients, tried in order.
					//
					// They are not interchangeable in practice: TikTok's CDN answers
					// expo-file-system with a ~500 byte body while returning the real
					// video to react-native-blob-util for the identical url, headers
					// and Range — which is why the size probe (blob-util) reported
					// 2.42 MB for a download (expo) that produced 502 bytes.
					//
					// Rather than hard-code which platform needs which client, try the
					// one that is working for Instagram/Facebook/Pinterest/X/Threads
					// and fall back when the result is implausibly small. Any future
					// CDN with the same quirk is then handled automatically.
					//
					// blob-util runs at one connection: the OutOfMemory crashes came
					// from concurrency and a memory-buffered HEAD, not from streaming
					// a single response to disk.
					const engines = ENABLE_PARALLEL_ENGINE
						? [
								{
									name: 'parallel',
									make: () =>
										startSegmentedDownload({
											url: job.url,
											headers: job.headers,
											destPath: job.destPath,
											connections: job.connections,
											probe: info,
											onProgress,
											onStatus,
										}),
								},
							]
						: [
								{
									name: 'expo',
									make: () =>
										startSimpleDownload({
											url: job.url,
											headers: job.headers,
											destPath: job.destPath,
											probe: info,
											onProgress,
											onStatus,
										}),
								},
								{
									name: 'blob-util',
									make: () =>
										startSegmentedDownload({
											url: job.url,
											headers: job.headers,
											destPath: job.destPath,
											connections: 1,
											probe: info,
											onProgress,
											onStatus,
										}),
								},
							];

					// Last resort: have the page fetch it.
					//
					// Some CDNs answer a native HEAD correctly and then refuse the
					// body — TikTok returns a 502-byte error page to one client and
					// resets the connection for the other. A native request cannot
					// be made to look right, because `document.cookie` cannot read
					// HttpOnly session cookies. A fetch inside the WebView carries
					// them by construction.
					//
					// Only offered while a page is actually loaded; without a live
					// session there is nothing to borrow.
					if (ENABLE_WEBVIEW_BRIDGE && getBridgeInjector()) {
						engines.push({
							name: 'webview',
							make: () =>
								startBridgeDownload({
									url: job.url,
									destPath: job.destPath,
									probe: info,
									injectJs: getBridgeInjector(),
									onProgress,
									onStatus,
								}),
						});
					}

					result = await runEngines(engines, job, info, patch, controllers);
				}

				// The manifest branch above sets its own controller; run it here.
				if (!result) {
					controllers.current.set(job.id, controller);
					result = await controller.promise;
					controllers.current.delete(job.id);

					if (!plausibleResult(result, null)) {
						throw new Error(smallResultMessage(result));
					}
				}

				patch(job.id, { status: JOB.SAVING });
				const assetUri = await saveToGallery(job, result);

				// Extract a still from the file we just wrote. The scraped remote
				// thumbnail is signed and expires — which is why old library tiles
				// went blank — and TikTok often exposes none at all.
				const localThumb = await localThumbnail(
					toUri(result.path),
					job.thumbnail,
				);

				const item = {
					id: job.id,
					title: job.title,
					thumbnail: job.thumbnail,
					// A still extracted from the file itself; unlike the scraped url
					// this cannot expire.
					localThumb,
					uri: assetUri,
					// A file:// uri, not a bare path — the player needs something it
					// can open, and this is the copy we own and the OS won't relocate.
					localPath: toUri(result.path),
					type: job.isImage ? 'image' : 'video',
					date: new Date().toLocaleDateString(),
					bytes: result.size,
					size: humanSize(result.size) || '—',
				};

				patch(job.id, {
					status: JOB.DONE,
					percent: 1,
					received: result.size,
					total: result.size,
					speed: 0,
					speeds: [],
					uri: assetUri,
					sizeLabel: humanSize(result.size),
					finishedAt: Date.now(),
				});

				try {
					onCompleteRef.current && onCompleteRef.current(item);
				} catch (e) {}
			} catch (e) {
				controllers.current.delete(job.id);
				const cancelled = /cancel/i.test(e?.message || '');
				patch(job.id, {
					status: cancelled ? JOB.CANCELLED : JOB.ERROR,
					speed: 0,
					speeds: [],
					// A failed job showed a full bar at 100%, because a 502-byte error
					// body is 100% of 502 bytes. Nothing was downloaded, so show that.
					percent: 0,
					received: 0,
					error: cancelled ? null : friendlyError(e),
					rawError: cancelled ? null : String(e?.message || e || ''),
				});
			} finally {
				// Released only now, so the scheduler can never pick this job up a
				// second time while it was in flight. Retry re-adds it to the queue.
				started.current.delete(job.id);
			}
		},
		[patch, saveToGallery],
	);

	// ---- scheduler --------------------------------------------------------
	// Keeps at most MAX_PARALLEL_DOWNLOADS jobs running; each of those opens
	// DOWNLOAD_CONNECTIONS sockets of its own.
	const pump = useCallback(() => {
		if (pumping.current) return;
		pumping.current = true;

		// Defer so we always read state written by the dispatch that woke us.
		setTimeout(() => {
			pumping.current = false;
			const list = jobsRef.current;
			// PAUSED counts as occupying a slot: it still owns an engine controller
			// and its sockets resume on demand, so ignoring it would let a resume
			// push us past MAX_PARALLEL_DOWNLOADS.
			const running = list.filter(
				(j) =>
					j.status === JOB.PROBING ||
					j.status === JOB.DOWNLOADING ||
					j.status === JOB.PAUSED ||
					j.status === JOB.MERGING ||
					j.status === JOB.SAVING,
			).length;

			const free = MAX_PARALLEL_DOWNLOADS - running;
			if (free <= 0) return;

			list
				.filter((j) => j.status === JOB.QUEUED && !started.current.has(j.id))
				.slice(-free) // list is newest-first, so the tail is the oldest
				.reverse() // …run them oldest-first
				.forEach((j) => {
					started.current.add(j.id);
					runJob(j);
				});
		}, 0);
	}, [runJob]);

	useEffect(() => {
		pump();
	}, [jobs, pump]);

	// ---- intents ----------------------------------------------------------

	/**
	 * @param {object} spec
	 * @param {string} spec.url        direct CDN url
	 * @param {object} spec.headers
	 * @param {string} spec.title
	 * @param {string} [spec.thumbnail]
	 * @param {object} [spec.format]   used only to pick the file extension
	 */
	const enqueue = useCallback(
		(spec) => {
			const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
			const ext = extFor(spec.format || { mimeType: spec.mimeType });
			const base = safeName(spec.title);
			const filename = `${base}_${Date.now()}.${ext}`;

			const job = {
				id,
				title: spec.title || 'Video',
				filename,
				thumbnail: spec.thumbnail || null,
				url: spec.url,
				headers: spec.headers || {},
				sourceUrl: spec.sourceUrl || null,
				connections: spec.connections || DOWNLOAD_CONNECTIONS,
				destPath: `${fs.dirs.DocumentDir}/${filename}`,
				// A manifest is assembled from segments, not range-requested.
				isManifest:
					ENABLE_SEGMENT_STREAMS && !!(spec.format && spec.format.isManifest),
				segmentsDone: 0,
				segmentsTotal: 0,
				isImage: ext === 'jpg',
				status: JOB.QUEUED,
				received: 0,
				total: 0,
				percent: 0,
				speed: 0,
				speeds: [],
				sizeLabel: null,
				error: null,
				uri: null,
				createdAt: Date.now(),
			};

			dispatch({ type: 'add', job });
			return id;
		},
		[],
	);

	const pause = useCallback(
		(id) => {
			const c = controllers.current.get(id);
			// No controller means the job hasn't reached the engine yet (still
			// queued or probing). Reporting PAUSED there would be a lie — the work
			// would carry on — so do nothing and let the UI stay honest.
			if (c) c.pause();
		},
		[],
	);

	const resume = useCallback(
		(id) => {
			const c = controllers.current.get(id);
			if (c) {
				c.resume();
				return;
			}
			// Never started (or the app was backgrounded away) — requeue it, but
			// only if it really is idle, so we can't stomp a job that is in flight.
			const job = jobsRef.current.find((j) => j.id === id);
			if (!job || job.status === JOB.PROBING || job.status === JOB.DOWNLOADING) {
				return;
			}
			started.current.delete(id);
			patch(id, { status: JOB.QUEUED, error: null });
		},
		[patch],
	);

	const cancel = useCallback(
		(id) => {
			const c = controllers.current.get(id);
			if (c) c.cancel();
			controllers.current.delete(id);
			patch(id, { status: JOB.CANCELLED, speed: 0, speeds: [] });
		},
		[patch],
	);

	const retry = useCallback(
		(id) => {
			started.current.delete(id);
			patch(id, {
				status: JOB.QUEUED,
				error: null,
				received: 0,
				total: 0,
				percent: 0,
				speed: 0,
				speeds: [],
			});
		},
		[patch],
	);

	const remove = useCallback((id) => {
		const c = controllers.current.get(id);
		if (c) c.cancel();
		controllers.current.delete(id);
		started.current.delete(id);
		dispatch({ type: 'remove', id });
	}, []);

	const clearFinished = useCallback(() => dispatch({ type: 'clearFinished' }), []);

	// Tear down every socket if the provider unmounts.
	useEffect(
		() => () => {
			controllers.current.forEach((c) => {
				try {
					c.cancel();
				} catch (e) {}
			});
			controllers.current.clear();
		},
		[],
	);

	const activeJobs = useMemo(() => jobs.filter((j) => isActive(j.status)), [jobs]);

	const value = useMemo(
		() => ({
			jobs,
			activeJobs,
			activeCount: activeJobs.length,
			enqueue,
			pause,
			resume,
			cancel,
			retry,
			remove,
			clearFinished,
		}),
		[jobs, activeJobs, enqueue, pause, resume, cancel, retry, remove, clearFinished],
	);

	return (
		<DownloadsContext.Provider value={value}>{children}</DownloadsContext.Provider>
	);
}
