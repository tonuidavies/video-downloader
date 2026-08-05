// ==========================================
// The injected capture script.
//
// INJECTED_JS is a template literal full of escaped regexes. A slip there makes
// it a syntax error, the WebView silently runs nothing, and every download
// quietly falls back to the backend — the app still works, just slowly, which
// is exactly the kind of regression nobody notices for weeks.
//
// So: assert it parses, and assert it actually finds media on a realistic page.
// ==========================================
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const parser = require('@babel/parser');

const { loadSrc, SRC } = require('./helpers/loadEsm');
const { createPage } = require('./helpers/dom');

const cap = loadSrc('capture.js');

/** Instagram-shaped GraphQL payload, escaped the way the wire delivers it. */
const IG_PAYLOAD = JSON.stringify({
	items: [
		{
			video_versions: [
				{
					width: 720,
					height: 1280,
					url: 'https:\\/\\/scontent.cdninstagram.com\\/HD.mp4?efg=abc\\u0026_nc=x',
				},
				{
					width: 480,
					height: 854,
					url: 'https:\\/\\/scontent.cdninstagram.com\\/SD.mp4?efg=def',
				},
			],
		},
	],
}).replace(/\\\\/g, '\\');

/**
 * Media candidates only.
 *
 * The script also posts a `diag` heartbeat describing the page. It shares the
 * channel but is never a download candidate, so it is filtered here rather
 * than leaving every assertion below to remember it exists.
 */
function runInjected(pageOpts) {
	const { sandbox, posted } = createPage(pageOpts);
	vm.createContext(sandbox);
	vm.runInContext(cap.INJECTED_JS, sandbox);
	return posted.filter((p) => p.t !== 'diag');
}

/** The heartbeat messages, for the tests that are about the heartbeat. */
function runInjectedDiag(pageOpts) {
	const { sandbox, posted } = createPage(pageOpts);
	vm.createContext(sandbox);
	vm.runInContext(cap.INJECTED_JS, sandbox);
	return posted.filter((p) => p.t === 'diag');
}

describe('INJECTED_JS source', () => {
	test('is syntactically valid JavaScript after template escaping', () => {
		assert.doesNotThrow(() =>
			parser.parse(cap.INJECTED_JS, { sourceType: 'script' }),
		);
	});

	test('contains no template interpolation', () => {
		// A stray ${...} would be evaluated at build time in the app's scope
		// rather than inside the page, which is both wrong and a injection risk.
		const raw = fs.readFileSync(path.join(SRC, 'capture.js'), 'utf8');
		const start = raw.indexOf('export const INJECTED_JS = `');
		const body = raw.slice(start, raw.indexOf('\n`;', start));
		assert.equal(body.includes('${'), false);
	});

	test('is idempotent — a second injection does nothing', () => {
		// react-native-webview injects both before content load and after, so the
		// script runs at least twice on every page.
		const { sandbox, posted } = createPage({
			href: 'https://www.instagram.com/reel/x/',
			meta: { 'og:video': 'https://cdn/OG.mp4' },
		});
		vm.createContext(sandbox);
		vm.runInContext(cap.INJECTED_JS, sandbox);
		const afterFirst = posted.length;
		vm.runInContext(cap.INJECTED_JS, sandbox);
		assert.equal(posted.length, afterFirst, 'second run must not re-post');
	});
});

describe('INJECTED_JS behaviour on an Instagram reel', () => {
	const posted = runInjected({
		href: 'https://www.instagram.com/reel/DakligUNF24/',
		title: 'Reel',
		cookie: 'sessionid=xyz',
		meta: {
			'og:video': 'https://scontent.cdninstagram.com/OG.mp4?x=1',
			'og:title': 'Tonui Davies shared this reel with you',
			'og:image': 'https://scontent.cdninstagram.com/thumb.jpg',
		},
		jsonBlocks: [IG_PAYLOAD],
		videoSrcs: [
			'https://scontent.cdninstagram.com/PLAY.mp4?bytestart=0&byteend=9999&sig=k',
		],
		resources: ['https://scontent.cdninstagram.com/seg.mp4?bytestart=0&byteend=500'],
	});

	test('extracts video_versions with dimensions', () => {
		const hd = posted.find((p) => p.url && p.url.includes('HD.mp4'));
		assert.ok(hd, 'the HD rendition should be reported');
		assert.equal(hd.kind, 'json');
		assert.equal(hd.height, 1280);
	});

	test('unescapes urls out of the JSON payload', () => {
		const hd = posted.find((p) => p.url && p.url.includes('HD.mp4'));
		assert.ok(hd.url.startsWith('https://scontent.cdninstagram.com/'));
		assert.ok(hd.url.includes('&_nc=x'), 'the \\u0026 should be a real &');
	});

	test('picks up og:video and the <video> element too', () => {
		assert.ok(posted.some((p) => p.kind === 'og'));
		assert.ok(posted.some((p) => p.kind === 'video'));
	});

	test('attaches page title and cookie to candidates', () => {
		assert.equal(posted[0].title, 'Tonui Davies shared this reel with you');
		assert.equal(posted[0].cookie, 'sessionid=xyz');
	});

	test('the winning candidate is the HD progressive file', () => {
		// This is the end-to-end assertion that matters: after ranking, the app
		// must choose the full-quality file, not the og reencode or a segment.
		const best = posted
			.map((p) => cap.parseCaptureMessage(JSON.stringify(p)))
			.filter((c) => c && !c.signal)
			.reduce((a, b) => (b.rank > a.rank ? b : a));

		assert.equal(best.kind, 'json');
		assert.equal(best.height, 1280);
		assert.ok(best.url.includes('HD.mp4'));
	});

	test('segment urls are normalized back to the full file', () => {
		const play = posted.find((p) => p.url && p.url.includes('PLAY.mp4'));
		const parsed = cap.parseCaptureMessage(JSON.stringify(play));
		assert.equal(parsed.url, 'https://scontent.cdninstagram.com/PLAY.mp4?sig=k');
	});
});

describe('INJECTED_JS on a TikTok video', () => {
	// TikTok hydrates into __UNIVERSAL_DATA_FOR_REHYDRATION__ and its playAddr
	// has NO file extension:
	//   https://v16-webapp-prime.tiktok.com/video/tos/useast2a/.../oEBxyz?a=1988
	// The capture script used to require `.mp4`, so it dropped every TikTok
	// candidate and the app hit the backend for the entire platform.
	const PLAY_ADDR_ESCAPED =
		'https:\\u002F\\u002Fv16-webapp-prime.tiktok.com\\u002Fvideo\\u002Ftos\\u002Fuseast2a\\u002Ftos-useast2a-ve-0068c001\\u002FoEBxyz?a=1988\\u0026bti=ODszNWYuMDE6\\u0026ch=0';

	const HYDRATION = `{"__DEFAULT_SCOPE__":{"webapp.video-detail":{"itemInfo":{"itemStruct":{"id":"7668256228778265864","video":{"playAddr":"${PLAY_ADDR_ESCAPED}","downloadAddr":"${PLAY_ADDR_ESCAPED}","width":576,"height":1024}}}}}}`;

	const posted = runInjected({
		href: 'https://www.tiktok.com/@joykering1/video/7668256228778265864',
		title: 'TikTok',
		scriptsById: { __UNIVERSAL_DATA_FOR_REHYDRATION__: HYDRATION },
		meta: { 'og:image': 'https://p16-sign.tiktokcdn.com/thumb.jpeg' },
	});

	test('captures the extension-less playAddr', () => {
		const hit = posted.find((p) => p.url && p.url.includes('v16-webapp-prime'));
		assert.ok(
			hit,
			`no TikTok candidate captured — posted: ${JSON.stringify(posted.map((p) => p.url))}`,
		);
		assert.equal(hit.kind, 'json');
	});

	test('unescapes the \\u002F path separators', () => {
		const hit = posted.find((p) => p.url && p.url.includes('v16-webapp-prime'));
		assert.ok(hit.url.startsWith('https://v16-webapp-prime.tiktok.com/video/tos/'));
		assert.ok(hit.url.includes('&bti='), 'the \\u0026 should be a real &');
	});

	test('the winning candidate arms the download button', () => {
		// The end-to-end assertion: whatever the page threw at us, the app must
		// end up with a usable candidate WITHOUT touching the backend.
		const candidates = posted
			.map((p) => cap.parseCaptureMessage(JSON.stringify(p)))
			.filter((c) => c && !c.signal);

		assert.ok(candidates.length, 'a TikTok page must arm from the client alone');
		const best = candidates.reduce((a, b) => (b.rank > a.rank ? b : a));
		assert.ok(best.rank >= cap.ARM_THRESHOLD, 'must clear the arming bar');
		assert.ok(best.url.includes('v16-webapp-prime.tiktok.com'));
	});
});

describe('INJECTED_JS on a DASH/MSE page', () => {
	test('reports an mse signal so the app can escalate immediately', () => {
		const { sandbox, posted } = createPage({
			href: 'https://www.facebook.com/watch/?v=1',
			useMediaSource: true,
		});
		vm.createContext(sandbox);
		vm.runInContext(cap.INJECTED_JS, sandbox);

		// The player attaches a SourceBuffer; our hook should fire.
		const ms = new sandbox.MediaSource();
		ms.addSourceBuffer('video/mp4');

		const signal = posted.find((p) => p.kind === 'mse');
		assert.ok(signal, 'an mse signal should be posted');
		assert.equal(signal.signal, true);
		assert.equal(cap.isBackendSignal(signal.kind), true);
	});
});

describe('the combined file for Facebook and X', () => {
	// Both pages put only PER-TRACK urls on the wire — Facebook a DASH
	// representation with no audio, X an HLS video or audio rendition. Those
	// download cleanly and produce a silent or corrupt file. The muxed file
	// exists only in the page's own JSON, so these two extractions are the
	// difference between a working download and a broken one.

	test('X: takes the highest-bitrate mp4 from variants', () => {
		const payload = JSON.stringify({
			video_info: {
				variants: [
					{
						bitrate: 632000,
						content_type: 'video/mp4',
						url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/640x360/low.mp4',
					},
					{
						bitrate: 2176000,
						content_type: 'video/mp4',
						url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/1280x720/high.mp4',
					},
					{
						content_type: 'application/x-mpegURL',
						url: 'https://video.twimg.com/ext_tw_video/1/pu/pl/x.m3u8',
					},
				],
			},
		});
		const posted = runInjected({
			href: 'https://x.com/u/status/1',
			jsonBlocks: [payload],
		});
		const hit = posted.find((p) => p.url && p.url.includes('high.mp4'));
		assert.ok(hit, 'the highest-bitrate mp4 must be posted');
		assert.equal(hit.kind, 'json');
	});

	test('Facebook: picks up the progressive url keys', () => {
		const payload = JSON.stringify({
			playable_url_quality_hd: 'https://video.xx.fbcdn.net/v/t42/hd.mp4?_nc=1',
			playable_url: 'https://video.xx.fbcdn.net/v/t42/sd.mp4?_nc=1',
		});
		const posted = runInjected({
			href: 'https://www.facebook.com/watch/?v=1',
			jsonBlocks: [payload],
		});
		assert.ok(
			posted.some((p) => p.url && p.url.includes('hd.mp4')),
			'the HD progressive url must be captured',
		);
	});

	test('an audio-only track never arms', () => {
		// It downloads perfectly and saves a silent video — nothing downstream
		// would catch it.
		const audio = cap.parseCaptureMessage(
			JSON.stringify({
				t: 'media',
				kind: 'json',
				url: 'https://video.twimg.com/ext_tw_video/1/pu/aud/mp4a/0/0/128000/a.mp4',
			}),
		);
		assert.equal(audio, null);
	});

	test('the combined file outranks anything seen on the wire', () => {
		const json = cap.parseCaptureMessage(
			JSON.stringify({ t: 'media', kind: 'json', url: 'https://cdn/x.mp4' }),
		);
		const wire = cap.parseCaptureMessage(
			JSON.stringify({ t: 'media', kind: 'net', url: 'https://cdn/x.mp4' }),
		);
		assert.ok(json.rank > wire.rank);
	});
});

describe('the diagnostic heartbeat', () => {
	// Without it, "nothing captured" is ambiguous: a login wall, a blocked
	// injection and a page that has not played yet look identical from the app
	// side, and they need different fixes. So it must survive on a page with no
	// media at all — that is precisely the case it exists to explain.
	test('reports on a page with nothing on it', () => {
		const diag = runInjectedDiag({
			href: 'https://example.com/article',
			meta: { 'og:title': 'An article' },
		});
		assert.ok(diag.length >= 1, 'a heartbeat must be posted');
		assert.equal(diag[0].videos, 0);
		assert.equal(diag[0].og, false);
	});

	test('parses into the shape the readout expects', () => {
		const [raw] = runInjectedDiag({ href: 'https://example.com/a' });
		const d = cap.parseDiagMessage(JSON.stringify(raw));
		assert.ok(d, 'a diag message must parse');
		assert.equal(typeof d.login, 'boolean');
		assert.equal(typeof d.videos, 'number');
	});

	test('is never mistaken for a download candidate', () => {
		const [raw] = runInjectedDiag({ href: 'https://example.com/a' });
		assert.equal(cap.parseCaptureMessage(JSON.stringify(raw)), null);
	});
});

describe('INJECTED_JS on a page with no media', () => {
	test('posts nothing rather than throwing', () => {
		const posted = runInjected({
			href: 'https://example.com/article',
			meta: { 'og:title': 'An article' },
		});
		assert.equal(posted.length, 0);
	});
});
