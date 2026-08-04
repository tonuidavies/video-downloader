#!/usr/bin/env node
// ==========================================
// Mutation check — does the suite still have teeth?
//
// A green test run only means something if the tests would go red when the code
// breaks. This reintroduces each bug the suite was written to catch, one at a
// time, and fails if the suite stays green.
//
// Run it after changing tests, or whenever a passing suite starts feeling too
// comfortable:
//
//     node tests/tools/mutation-check.js
//
// Every mutation is applied to a real source file and reverted in a finally
// block. If the process is killed mid-run, `git checkout src/` restores it.
// ==========================================
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const src = (f) => path.join(ROOT, 'src', f);

/**
 * @typedef {object} Mutation
 * @property {string} name    what bug this recreates
 * @property {string} file    absolute path
 * @property {string} find    exact substring to replace
 * @property {string} replace the broken version
 * @property {string} tests   test file that must go red
 */

/** @type {Mutation[]} */
const MUTATIONS = [
	{
		name: 'merge no longer trims a part that grew after cancel',
		why: 'duplicated bytes on pause/resume — the file plays halfway then breaks',
		file: src('downloader.js'),
		find: 'if (onDisk > part.length) {',
		replace: 'if (false) {',
		tests: 'tests/engine.test.js',
	},
	{
		name: 'a ranged chunk accepts a 200 response',
		why: 'each chunk holds a full copy; the merge silently drops the rest',
		file: src('downloader.js'),
		find: '\t\t\t\t\tif (status !== 206) {',
		replace: '\t\t\t\t\tif (false) {',
		tests: 'tests/engine.test.js',
	},
	{
		name: 'Content-Range is no longer validated',
		why: 'a CDN that shifts the window misassembles the file',
		file: src('downloader.js'),
		find: 'if (actualStart != null && actualStart !== expectedStart) {',
		replace: 'if (false) {',
		tests: 'tests/engine.test.js',
	},
	{
		name: 'the assembled-size guard is removed',
		why: 'corrupt files reach the gallery instead of erroring',
		file: src('downloader.js'),
		find: 'if (state.total > 0 && size !== state.total) {',
		replace: 'if (false) {',
		tests: 'tests/engine.test.js',
	},
	{
		name: 'stripByteRange goes back to regex-and-patch',
		why: 'leaves a dangling `?&`, which some CDNs reject',
		file: src('capture.js'),
		find: '\tconst kept = query.split(\'&\').filter((p) => p && !/^byte(start|end)=/i.test(p));\n\treturn kept.length ? `${base}?${kept.join(\'&\')}${hash}` : `${base}${hash}`;',
		replace:
			'\treturn String(u)\n\t\t.replace(/([?&])byte(start|end)=\\d+/gi, \'$1\')\n\t\t.replace(/[?&]+$/, \'\')\n\t\t.replace(/\\?&/, \'?\')\n\t\t.replace(/&&+/g, \'&\');',
		tests: 'tests/capture.test.js',
	},
	{
		name: 'cookies are forwarded on a host-substring match',
		why: 'sends instagram.com session cookies to fbcdn.net',
		file: src('capture.js'),
		find: '\tconst pageDomain = registrableDomain(pageUrl);\n\tif (cookie && pageDomain && pageDomain === registrableDomain(mediaUrl)) {',
		replace:
			'\tif (cookie && /reddit|facebook|fbcdn|vimeo|instagram/i.test(String(mediaUrl))) {',
		tests: 'tests/capture.test.js',
	},
	{
		name: 'the backend API key is added to CDN headers',
		why: 'leaks a shared secret to Instagram and TikTok',
		file: src('capture.js'),
		find: "\t\t'Accept-Language': 'en-US,en;q=0.9',\n\t};",
		replace:
			"\t\t'Accept-Language': 'en-US,en;q=0.9',\n\t\t'X-API-Key': require('./constants').API_KEY,\n\t};",
		tests: 'tests/capture.test.js tests/structure.test.js',
	},
	{
		name: 'the injected script has a syntax error',
		why: 'all client capture silently stops; everything falls back to the backend',
		file: src('capture.js'),
		find: "  function meta(p){",
		replace: "  function meta(p){ (((",
		tests: 'tests/injected.test.js',
	},
	{
		name: 'the browser arms the backend on every page load',
		why: "ships the user's whole browsing history to the server",
		file: src('HomeScreen.js'),
		find: 'if (u && u !== lastExtractedUrl.current && looksLikeSupportedLink(u)) {',
		replace: 'if (u && u !== lastExtractedUrl.current) {',
		tests: 'tests/structure.test.js',
	},
	{
		name: 'segments are appended as they land, not by index',
		why: 'a worker pool finishes out of order; the file looks right and is unplayable',
		file: src('downloader.js'),
		find: '\t\tfor (let i = 0; i < total; i += 1) {\n\t\t\tconst part = parts[i];',
		replace:
			'\t\tfor (const part of parts.filter(Boolean).slice().reverse()) {\n\t\t\tif (!part) continue;',
		tests: 'tests/segments.test.js',
	},
	{
		name: 'DASH with separate audio is accepted',
		why: 'concatenating video-only segments saves a silent video, silently',
		file: src('manifest.js'),
		find: '\tif (videoSets.length && audioSets.length) {',
		replace: '\tif (false) {',
		tests: 'tests/manifest.test.js',
	},
	{
		name: 'the HLS init segment is dropped',
		why: 'an fMP4 stream is undecodable without it, but still assembles',
		file: src('manifest.js'),
		find: '\t\turls: initUrl ? [initUrl, ...segments] : segments,\n\t\tcount: segments.length,\n\t\theight,\n\t\tkind: \'hls\',',
		replace: '\t\turls: segments,\n\t\tcount: segments.length,\n\t\theight,\n\t\tkind: \'hls\',',
		tests: 'tests/manifest.test.js',
	},
	{
		name: 'the bridge writes chunks out of order',
		why: 'produces a file of the right size that will not play',
		file: src('bridgeDownloader.js'),
		find: '\t\t\tif (msg.seq !== state.nextSeq) {',
		replace: '\t\t\tif (false) {',
		tests: 'tests/bridge.test.js',
	},
	{
		name: 'the in-page fetch drops credentials',
		why: 'loses the HttpOnly session cookies that are the whole point',
		file: src('webviewBridge.js'),
		find: "credentials: 'include', cache: 'no-store'",
		replace: "cache: 'no-store'",
		tests: 'tests/bridge.test.js',
	},
	{
		name: 'the bridge size cap is removed',
		why: 'a large video is base64-buffered in the WebView heap',
		file: src('webviewBridge.js'),
		find: 'export const BRIDGE_MAX_BYTES = 60 * 1024 * 1024;',
		replace: 'export const BRIDGE_MAX_BYTES = Number.MAX_SAFE_INTEGER;',
		tests: 'tests/bridge.test.js',
	},
	{
		name: 'no fallback to the second HTTP client',
		why: 'TikTok returns ~500 bytes to expo but the real video to blob-util',
		file: src('downloads.js'),
		find: '\t\t\tif (plausibleResult(result, probe)) {',
		replace: '\t\t\tif (true) {',
		tests: 'tests/engineFallback.test.js',
	},
	{
		name: 'a cancelled download falls through to the next client',
		why: 're-downloads the file the user just stopped',
		file: src('downloads.js'),
		find: "\t\t\tif (/cancel/i.test(e?.message || '')) throw e;\n\t\t\tlastError = e;",
		replace: '\t\t\tlastError = e;',
		tests: 'tests/engineFallback.test.js',
	},
	{
		name: 'TikTok requests stop being ranged',
		why: "TikTok's CDN returns a near-empty body for an unranged GET",
		file: src('capture.js'),
		find: "\tif (TIKTOK_MEDIA.test(String(mediaUrl || ''))) {\n\t\th.Range = 'bytes=0-';\n\t}",
		replace: '',
		tests: 'tests/capture.test.js',
	},
	{
		name: 'the destination is not cleared before downloading',
		why: 'expo appends to an existing file — a stale partial doubles the video',
		file: src('simpleDownloader.js'),
		find: '\t\t\tif (existing.exists) await deleteAsync(fileUri, { idempotent: true });',
		replace: '\t\t\tif (false) await deleteAsync(fileUri, { idempotent: true });',
		tests: 'tests/simpleDownloader.test.js',
	},
	{
		name: 'a truncated download is accepted',
		why: 'saves a video that plays halfway and stops',
		file: src('simpleDownloader.js'),
		find: '\t\tif (state.total > 0 && size < state.total * 0.98) {',
		replace: '\t\tif (false) {',
		tests: 'tests/simpleDownloader.test.js',
	},
	{
		name: 'the global request-concurrency cap is removed',
		why: '8 open HTTP/2 streams x a 16 MB window each -> OutOfMemoryError',
		file: src('downloader.js'),
		find: 'const MAX_CONCURRENT_REQUESTS = 3;',
		replace: 'const MAX_CONCURRENT_REQUESTS = 99;',
		tests: 'tests/engine.test.js',
	},
	{
		name: 'the probe fetches without a path again',
		why: 'RNBU buffers the whole body in memory -> OutOfMemoryError on a large video',
		file: src('downloader.js'),
		find: '\tconst task = ReactNativeBlobUtil.config({\n\t\tpath,\n\t\toverwrite: true,',
		replace: '\tconst task = ReactNativeBlobUtil.config({\n\t\toverwrite: true,',
		tests: 'tests/structure.test.js',
	},
	{
		name: 'a failed attempt discards its partial bytes',
		why: 'every retry restarts from zero, so a truncating CDN is fatal',
		file: src('downloader.js'),
		find: '\t\t\t\tconst salvaged = await salvagePartial(c, attemptPath);',
		replace: '\t\t\t\tconst salvaged = 0; await safeUnlink(attemptPath);',
		tests: 'tests/engine.test.js',
	},
	{
		name: 'no single-stream escalation when parallel ranges fail',
		why: 'CDNs that throttle concurrent ranges become unrecoverable',
		file: src('downloader.js'),
		find: '\t\t\tif (state.cancelled || !splittable) throw e;',
		replace: '\t\t\tthrow e;',
		tests: 'tests/engine.test.js',
	},
	{
		name: 'gzip is allowed on media requests',
		why: 'transparent decompression desyncs the byte count -> "Download interrupted."',
		file: src('capture.js'),
		find: "\t\t'Accept-Encoding': 'identity',",
		replace: '',
		tests: 'tests/capture.test.js',
	},
	{
		name: 'capture requires a file extension again',
		why: 'TikTok playAddr urls have none — the whole platform falls to the backend',
		file: src('capture.js'),
		find: '\tif (MEDIA_HOST.test(s)) return true;\n\treturn TRUSTED_KINDS.has(kind);',
		replace: '\treturn false;',
		tests: 'tests/capture.test.js',
	},
	{
		name: 'the injected script requires a file extension again',
		why: 'same bug, in-page: no TikTok candidate is ever posted',
		file: src('capture.js'),
		find: '        if (!hasExt && !mediaHost && !trusted) return;',
		replace: '        if (!hasExt) return;',
		tests: 'tests/injected.test.js',
	},
	{
		name: 'scanJsonText bails on payloads without a .mp4 string',
		why: "TikTok's hydration blob is skipped before it is ever parsed",
		file: src('capture.js'),
		find: "      if (text.indexOf('.mp4') === -1 && text.indexOf('.m3u8') === -1\n          && text.indexOf('playAddr') === -1 && text.indexOf('video_versions') === -1\n          && text.indexOf('video_url') === -1 && text.indexOf('/video/tos/') === -1) return;",
		replace: "      if (text.indexOf('.mp4') === -1 && text.indexOf('.m3u8') === -1) return;",
		tests: 'tests/injected.test.js',
	},
	{
		name: 'trusty:true comes back on the probe',
		why: 'Android throws IllegalStateException and every download fails at 0%',
		file: src('downloader.js'),
		find: '\t\t\ttimeout: PROBE_TIMEOUT_MS,\n\t\t}).fetch(\'HEAD\', url, headers);',
		replace: '\t\t\ttimeout: PROBE_TIMEOUT_MS,\n\t\t\ttrusty: true,\n\t\t}).fetch(\'HEAD\', url, headers);',
		tests: 'tests/structure.test.js',
	},
	{
		name: 'the landing screen calls the backend on paste again',
		why: 'the backend wins the race and client capture can never take over',
		file: src('HomeScreen.js'),
		find: '\t// NOTE: the landing screen deliberately does NOT call the backend.',
		replace:
			'\tuseEffect(() => {\n\t\tif (browserUrl) return;\n\t\tconst t = setTimeout(() => triggerExtraction(urlInput), 450);\n\t\treturn () => clearTimeout(t);\n\t}, [urlInput, browserUrl, triggerExtraction]);\n\t// NOTE: the landing screen deliberately does NOT call the backend.',
		tests: 'tests/structure.test.js',
	},
	{
		name: 'a removed export is referenced again',
		why: 'DEFAULT_PORT never existed; the saved port was always undefined',
		file: src('storage.js'),
		find: '\tDOWNLOAD_CONNECTIONS,\n} from \'./constants\';',
		replace: "\tDOWNLOAD_CONNECTIONS,\n} from './constants';\nconst _port = DEFAULT_PORT;",
		tests: 'tests/structure.test.js',
	},
];

function runTests(files) {
	try {
		execFileSync(
			process.execPath,
			// A per-test timeout matters here: several mutations disable a guard
			// that would otherwise end a transfer, leaving a watchdog to run its
			// full 30s. Without this the mutated run takes longer than the clean
			// one by an order of magnitude.
			['--test', '--test-timeout=8000', ...files.split(' ')],
			{ cwd: ROOT, stdio: 'pipe', timeout: 120000 },
		);
		return true; // green
	} catch (e) {
		return false; // red
	}
}

// If this process is killed mid-mutation (a CI timeout, Ctrl-C), the `finally`
// below never runs and a deliberately broken file is left in src/. Restore on
// the way out. `git checkout src/` is still the backstop.
let inFlight = null;
const restoreInFlight = () => {
	if (inFlight) {
		fs.writeFileSync(inFlight.file, inFlight.original);
		inFlight = null;
	}
};
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
	process.on(sig, () => {
		restoreInFlight();
		process.exit(130);
	});
}
process.on('exit', restoreInFlight);

let survived = 0;
let killed = 0;

// Optional range, for running the (slow) set in batches: `... 0 4`
const from = Number(process.argv[2] ?? 0);
const to = Number(process.argv[3] ?? MUTATIONS.length);
const selected = MUTATIONS.slice(from, to);

console.log('Reintroducing known bugs — each one must turn the suite red.\n');

for (const m of selected) {
	const original = fs.readFileSync(m.file, 'utf8');

	if (!original.includes(m.find)) {
		console.log(`  SKIP  ${m.name}`);
		console.log(`        anchor not found in ${path.basename(m.file)} — update this mutation\n`);
		survived += 1;
		continue;
	}

	try {
		inFlight = { file: m.file, original };
		fs.writeFileSync(m.file, original.replace(m.find, m.replace));
		const green = runTests(m.tests);

		if (green) {
			survived += 1;
			console.log(`  SURVIVED  ${m.name}`);
			console.log(`            ${m.why}`);
			console.log(`            ${m.tests} stayed green — the bug is not covered\n`);
		} else {
			killed += 1;
			console.log(`  caught    ${m.name}`);
		}
	} finally {
		fs.writeFileSync(m.file, original);
		inFlight = null;
	}
}

console.log(`\n${killed} caught, ${survived} survived, ${selected.length} run`);
if (survived > 0) {
	console.log('\nA surviving mutation means that bug could come back unnoticed.');
	process.exit(1);
}
console.log('Every known bug is covered.');
