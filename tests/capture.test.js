// ==========================================
// Client-side capture: url hygiene, ranking, and header safety.
//
// When these break the app still "works" — it just silently falls back to the
// backend for everything, or grabs a DASH segment instead of the full file. So
// the failures are quiet and worth pinning down.
// ==========================================
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { loadSrc } = require('./helpers/loadEsm');

const cap = loadSrc('capture.js');
const { ENABLE_SEGMENT_STREAMS: SEGMENTS_ON } = loadSrc('constants.js');

describe('stripByteRange', () => {
	test('drops the DASH byte-range params, keeping the rest', () => {
		assert.equal(
			cap.normalizeMediaUrl(
				'https://cdn.fb/v.mp4?efg=1&bytestart=0&byteend=99999&sig=k',
			),
			'https://cdn.fb/v.mp4?efg=1&sig=k',
		);
	});

	test('leaves no dangling separator when the first param goes', () => {
		// The naive regex-and-patch version produced `?&sig=k` here, which some
		// CDNs reject outright.
		assert.equal(
			cap.normalizeMediaUrl('https://cdn.fb/v.mp4?bytestart=0&byteend=5&sig=k'),
			'https://cdn.fb/v.mp4?sig=k',
		);
	});

	test('drops the whole query when nothing survives', () => {
		assert.equal(
			cap.stripByteRange('https://cdn.fb/v.mp4?bytestart=0&byteend=5'),
			'https://cdn.fb/v.mp4',
		);
	});

	test('preserves the fragment', () => {
		assert.equal(
			cap.stripByteRange('https://cdn.fb/v.mp4?bytestart=0&a=1#t=3'),
			'https://cdn.fb/v.mp4?a=1#t=3',
		);
	});

	test('is a no-op on urls without a query', () => {
		assert.equal(
			cap.stripByteRange('https://cdn.fb/v.mp4'),
			'https://cdn.fb/v.mp4',
		);
	});
});

describe('cleanUrl', () => {
	test('unescapes JSON-encoded slashes and ampersands', () => {
		assert.equal(
			cap.normalizeMediaUrl(
				'https:\\/\\/scontent.cdninstagram.com\\/HD.mp4?a=1\\u0026b=2',
			),
			'https://scontent.cdninstagram.com/HD.mp4?a=1&b=2',
		);
	});

	test('unescapes HTML entities', () => {
		assert.equal(
			cap.cleanUrl('https://cdn/a.mp4?x=1&amp;y=2'),
			'https://cdn/a.mp4?x=1&y=2',
		);
	});
});

describe('url classification', () => {
	test('accepts real media urls', () => {
		assert.equal(cap.looksLikeMediaUrl('https://x.com/a.mp4?t=1'), true);
		assert.equal(cap.looksLikeMediaUrl('https://x.com/a.m3u8'), true);
		assert.equal(cap.looksLikeMediaUrl('https://x.com/a.webm'), true);
	});

	test('rejects page urls', () => {
		assert.equal(cap.looksLikeMediaUrl('https://x.com/reel/abc'), false);
		assert.equal(cap.looksLikeMediaUrl('not a url'), false);
	});

	// Regression: requiring a file extension silently dropped every TikTok
	// capture, because a playAddr has none — so the whole platform fell through
	// to the backend on every single video.
	const TIKTOK_PLAY_ADDR =
		'https://v16-webapp-prime.tiktok.com/video/tos/useast2a/tos-useast2a-ve-0068c001/oEBxyz?a=1988&bti=ODszNWYuMDE6&ch=0';

	test('accepts an extension-less TikTok playAddr from a trusted source', () => {
		assert.equal(cap.looksLikeMediaUrl(TIKTOK_PLAY_ADDR, 'json'), true);
		assert.equal(cap.looksLikeMediaUrl(TIKTOK_PLAY_ADDR, 'sigi'), true);
		assert.equal(cap.looksLikeMediaUrl(TIKTOK_PLAY_ADDR, 'video'), true);
	});

	test('accepts a known media host even from an untrusted source', () => {
		// `net` sees every request the page makes, so it is held to a stricter
		// standard — but a tiktokcdn host is unambiguous.
		assert.equal(cap.looksLikeMediaUrl(TIKTOK_PLAY_ADDR, 'net'), true);
	});

	test('still rejects an extension-less url from a bare network hit', () => {
		assert.equal(cap.looksLikeMediaUrl('https://example.com/api/v1/feed', 'net'), false);
	});

	test('rejects non-media assets even from a trusted source', () => {
		// A trusted source is allowed to skip the extension check, not to smuggle
		// a stylesheet through it.
		for (const u of [
			'https://cdn/app.js',
			'https://cdn/style.css',
			'https://cdn/page.html',
			'https://cdn/data.json',
		]) {
			assert.equal(cap.looksLikeMediaUrl(u, 'json'), false, u);
		}
	});

	test('parseCaptureMessage keeps an extension-less TikTok url', () => {
		const p = cap.parseCaptureMessage(
			JSON.stringify({ t: 'media', kind: 'sigi', url: TIKTOK_PLAY_ADDR }),
		);
		assert.ok(p, 'a TikTok playAddr must survive parsing');
		assert.equal(p.url, TIKTOK_PLAY_ADDR);
	});

	test('rejects blobs, data uris and login/tracking noise', () => {
		assert.equal(cap.isJunkUrl('blob:https://instagram.com/123'), true);
		assert.equal(cap.isJunkUrl('data:video/mp4;base64,AAAA'), true);
		assert.equal(cap.isJunkUrl('https://x.com/login/video.mp4'), true);
		assert.equal(cap.isJunkUrl('https://x.com/v/playback1.mp4'), true);
	});
});

describe('cdnHeaders', () => {
	test('never sends the backend API key to a CDN', () => {
		// The API key authenticates us to OUR server. Leaking it to Instagram
		// both exposes the secret and gives the CDN something to fingerprint.
		const constants = loadSrc('constants.js');
		const h = cap.cdnHeaders({
			pageUrl: 'https://www.instagram.com/reel/x/',
			mediaUrl: 'https://scontent.cdninstagram.com/a.mp4',
			cookie: 'sessionid=1',
		});
		const serialized = JSON.stringify(h);

		assert.equal(
			Object.keys(h).some((k) => /api.?key/i.test(k)),
			false,
			'no api-key-ish header may be present',
		);
		assert.equal(
			serialized.includes(constants.API_KEY),
			false,
			'the API key value must not appear in CDN headers',
		);
	});

	test('sets the Referer the CDN expects', () => {
		const h = cap.cdnHeaders({
			pageUrl: 'https://www.instagram.com/reel/x/',
			mediaUrl: 'https://scontent.cdninstagram.com/a.mp4',
		});
		assert.equal(h.Referer, 'https://www.instagram.com/');
		assert.ok(h['User-Agent']);
	});

	test('sends no Origin header', () => {
		// A browser doesn't send Origin for a simple media GET. Adding one makes
		// the request look like a CORS fetch, and some CDNs answer differently.
		const h = cap.cdnHeaders({
			pageUrl: 'https://www.instagram.com/reel/x/',
			mediaUrl: 'https://scontent.cdninstagram.com/a.mp4',
		});
		assert.equal(h.Origin, undefined);
	});

	test('asks TikTok for a ranged body', () => {
		// TikTok's CDN answers an unranged GET with a near-empty body. The
		// parallel engine hid this because every chunk request was ranged; the
		// single-stream path is not, so the header has to be explicit.
		const h = cap.cdnHeaders({
			pageUrl: 'https://www.tiktok.com/@a/video/1',
			mediaUrl: 'https://v16-webapp-prime.tiktok.com/video/tos/x?a=1',
		});
		assert.equal(h.Range, 'bytes=0-');
	});

	test('does not send Range to platforms that work without it', () => {
		// Instagram, Facebook, Pinterest, X and Threads all download correctly
		// with a plain GET. Changing their requests risks breaking what works.
		for (const url of [
			'https://scontent.cdninstagram.com/a.mp4',
			'https://scontent.xx.fbcdn.net/a.mp4',
			'https://i.pinimg.com/a.mp4',
			'https://video.twimg.com/a.mp4',
		]) {
			assert.equal(
				cap.cdnHeaders({ pageUrl: 'https://example.com/p', mediaUrl: url }).Range,
				undefined,
				url,
			);
		}
	});

	test('requests an identity encoding', () => {
		// blob-util compares bytes written against the advertised Content-Length
		// and calls any mismatch "Download interrupted." Transparent gzip breaks
		// that equality, so compression is refused outright.
		const h = cap.cdnHeaders({
			pageUrl: 'https://www.tiktok.com/@a/video/1',
			mediaUrl: 'https://v16-webapp-prime.tiktok.com/video/tos/x',
		});
		assert.equal(h['Accept-Encoding'], 'identity');
	});

	test('does not forward cookies across a registrable domain', () => {
		// document.cookie is read from the PAGE. Forwarding it to whatever host
		// serves the media hands an instagram.com session to fbcdn.net.
		assert.equal(
			cap.cdnHeaders({
				pageUrl: 'https://www.instagram.com/reel/x/',
				mediaUrl: 'https://scontent.xx.fbcdn.net/a.mp4',
				cookie: 'sessionid=1',
			}).Cookie,
			undefined,
		);
		assert.equal(
			cap.cdnHeaders({
				pageUrl: 'https://www.reddit.com/r/x',
				mediaUrl: 'https://v.redd.it/a.mp4',
				cookie: 'sid=1',
			}).Cookie,
			undefined,
		);
	});

	test('forwards cookies within the same registrable domain', () => {
		assert.equal(
			cap.cdnHeaders({
				pageUrl: 'https://www.vimeo.com/1',
				mediaUrl: 'https://player.vimeo.com/a.mp4',
				cookie: 'v=1',
			}).Cookie,
			'v=1',
		);
	});
});

describe('registrableDomain', () => {
	test('handles plain domains', () => {
		assert.equal(
			cap.registrableDomain('https://scontent.cdninstagram.com/x'),
			'cdninstagram.com',
		);
	});
	test('handles two-label public suffixes', () => {
		assert.equal(
			cap.registrableDomain('https://a.b.example.co.uk/x'),
			'example.co.uk',
		);
	});
	test('returns empty for garbage rather than throwing', () => {
		assert.equal(cap.registrableDomain('not a url'), '');
	});
});

describe('candidate ranking', () => {
	test('structured JSON outranks og:video', () => {
		// video_versions carries real dimensions and is the full progressive
		// file; og:video is often a lower-quality reencode.
		assert.ok(cap.RANK.json > cap.RANK.og);
	});

	test('bare network .mp4 hits never arm on their own', () => {
		// They are frequently DASH segments.
		assert.ok(cap.RANK.net < cap.ARM_THRESHOLD);
	});

	test('<video> src is trustworthy enough to arm', () => {
		assert.ok(cap.RANK.video >= cap.ARM_THRESHOLD);
	});

	test('mse is always a bare signal', () => {
		assert.equal(cap.isBackendSignal('mse'), true);
		assert.equal(cap.isBackendSignal('json'), false);
	});

	test('segment streaming stays OFF until proven on a device', () => {
		// This pins the value rather than reading it, because every other test
		// here derives its expectation FROM the flag and so passes either way.
		//
		// It is pinned OFF, not on. Switching it on broke Threads, which had
		// been working: manifests stopped going to the backend and on-device
		// assembly could not replace it. The unit tests below stayed green
		// throughout — they exercise manifests this repo wrote, not Facebook's.
		assert.equal(
			SEGMENTS_ON,
			false,
			'on-device assembly is unproven against live platform manifests',
		);
	});

	// Manifest handling is gated by ENABLE_SEGMENT_STREAMS, so these assert the
	// behaviour that matches the flag rather than pinning one state. They stay
	// meaningful whichever way it is set.
	test('manifest handling follows ENABLE_SEGMENT_STREAMS', () => {
		const on = SEGMENTS_ON;
		// Off: a manifest is something only the backend can turn into a file.
		// On: it arms locally and the segment path assembles it.
		assert.equal(cap.isBackendSignal('hls'), !on);
		assert.equal(cap.isBackendSignal('dash'), !on);
		assert.equal(cap.isManifestKind('hls'), on);
		assert.equal(cap.isManifestKind('dash'), on);
		assert.equal(cap.isManifestKind('json'), false);
	});

	test('a manifest url never arms as if it were a file', () => {
		// With the flag off this must come back as a signal, not a candidate —
		// arming on it would make the downloader fetch the playlist itself and
		// save a few KB of text as a .mp4.
		const p = cap.parseCaptureMessage(
			JSON.stringify({ t: 'media', kind: 'hls', url: 'https://cdn/master.m3u8' }),
		);
		if (SEGMENTS_ON) {
			assert.equal(p.signal, false);
			assert.equal(p.url, 'https://cdn/master.m3u8');
		} else {
			assert.equal(p.signal, true);
		}
	});

	test('a progressive file always outranks a manifest', () => {
		// If a page offers both, the plain mp4 is the better choice regardless —
		// no segments to join and no chance of a separate audio track.
		assert.ok(cap.RANK.json > cap.RANK.hls);
		assert.ok(cap.RANK.og > cap.RANK.dash);
	});

	test('mediaFromCapture flags manifests per the flag', () => {
		const m = cap.mediaFromCapture(
			{ url: 'https://cdn/master.m3u8', kind: 'hls', title: 'Clip' },
			'https://x.com/i/status/1',
		);
		assert.equal(m.formats[0].isManifest, SEGMENTS_ON);
	});

	test('mediaFromCapture leaves a plain file unflagged', () => {
		const m = cap.mediaFromCapture(
			{ url: 'https://cdn/v.mp4', kind: 'json', title: 'Clip', height: 720 },
			'https://x.com/p/1',
		);
		assert.equal(m.formats[0].isManifest, false);
	});
});

describe('parseCaptureMessage', () => {
	test('normalizes the url and carries dimensions through', () => {
		const p = cap.parseCaptureMessage(
			JSON.stringify({
				t: 'media',
				kind: 'json',
				url: 'https://cdn/a.mp4?bytestart=0&byteend=9&x=1',
				width: 720,
				height: 1280,
				title: 'T',
			}),
		);
		assert.equal(p.rank, cap.RANK.json);
		assert.equal(p.url, 'https://cdn/a.mp4?x=1');
		assert.deepEqual([p.width, p.height], [720, 1280]);
	});

	test('rejects junk', () => {
		assert.equal(
			cap.parseCaptureMessage(JSON.stringify({ t: 'media', kind: 'net', url: 'blob:x' })),
			null,
		);
		assert.equal(cap.parseCaptureMessage('not json'), null);
		assert.equal(cap.parseCaptureMessage(JSON.stringify({ t: 'other' })), null);
	});

	test('surfaces signals with no url', () => {
		const sig = cap.parseCaptureMessage(
			JSON.stringify({ t: 'media', kind: 'mse', url: null, signal: true }),
		);
		assert.equal(sig.signal, true);
		assert.equal(sig.kind, 'mse');
	});
});

describe('mediaFromCapture', () => {
	test('builds a format with direct url and CDN headers', () => {
		const m = cap.mediaFromCapture(
			{
				url: 'https://scontent.cdninstagram.com/HD.mp4',
				kind: 'json',
				title: 'Reel',
				thumb: 'https://cdn/t.jpg',
				height: 1280,
				width: 720,
			},
			'https://www.instagram.com/reel/x/',
		);
		assert.equal(m._source, 'client');
		assert.equal(m.formats.length, 1);
		assert.equal(m.formats[0].directUrl, m.formats[0].url);
		assert.equal(m.formats[0].quality, '1280p');
		assert.equal(m.formats[0].headers.Referer, 'https://www.instagram.com/');
	});
});
