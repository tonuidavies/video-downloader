// ==========================================
// HLS / DASH manifest parsing.
//
// Nothing here touches the network — these are pure parsers, so they're worth
// pinning down precisely. The failure mode to guard against is quiet: a
// mis-ordered or incomplete segment list produces a file that looks fine in
// the UI and is unplayable on disk.
// ==========================================
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { loadSrc } = require('./helpers/loadEsm');

const mf = loadSrc('manifest.js');

// ---------------------------------------------------------------------------
// Fixtures, shaped like what the platforms actually serve.
// ---------------------------------------------------------------------------

const HLS_MASTER = `#EXTM3U
#EXT-X-VERSION:6
#EXT-X-STREAM-INF:BANDWIDTH=832000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2"
360/playlist.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2"
720/playlist.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480,CODECS="avc1.4d401e,mp4a.40.2"
480/playlist.m3u8
`;

const HLS_FMP4_MEDIA = `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:4
#EXT-X-MAP:URI="init.mp4"
#EXTINF:4.000,
seg0.m4s
#EXTINF:4.000,
seg1.m4s
#EXTINF:2.500,
seg2.m4s
#EXT-X-ENDLIST
`;

const HLS_TS_MEDIA = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:10
#EXTINF:10.0,
seg0.ts
#EXTINF:10.0,
seg1.ts
#EXT-X-ENDLIST
`;

const DASH_VIDEO_ONLY = `<?xml version="1.0"?>
<MPD mediaPresentationDuration="PT0H0M30.0S">
  <Period>
    <AdaptationSet contentType="video" mimeType="video/mp4">
      <SegmentTemplate initialization="init-$RepresentationID$.m4s"
                       media="seg-$RepresentationID$-$Number%05d$.m4s"
                       startNumber="1" duration="2" timescale="1"/>
      <Representation id="v0" width="640" height="360" bandwidth="800000"/>
      <Representation id="v1" width="1280" height="720" bandwidth="2400000"/>
    </AdaptationSet>
  </Period>
</MPD>`;

const DASH_SEPARATE_AUDIO = `<?xml version="1.0"?>
<MPD mediaPresentationDuration="PT0H0M30.0S">
  <Period>
    <AdaptationSet contentType="video" mimeType="video/mp4">
      <SegmentTemplate initialization="v-init.m4s" media="v-$Number$.m4s"
                       startNumber="1" duration="2" timescale="1"/>
      <Representation id="v0" width="1280" height="720" bandwidth="2400000"/>
    </AdaptationSet>
    <AdaptationSet contentType="audio" mimeType="audio/mp4">
      <SegmentTemplate initialization="a-init.m4s" media="a-$Number$.m4s"
                       startNumber="1" duration="2" timescale="1"/>
      <Representation id="a0" bandwidth="128000"/>
    </AdaptationSet>
  </Period>
</MPD>`;

const DASH_TIMELINE = `<?xml version="1.0"?>
<MPD mediaPresentationDuration="PT0H0M12.0S">
  <Period>
    <AdaptationSet contentType="video" mimeType="video/mp4">
      <SegmentTemplate initialization="init.m4s" media="s-$Number$.m4s" startNumber="1">
        <SegmentTimeline>
          <S t="0" d="4000" r="2"/>
          <S d="2000"/>
        </SegmentTimeline>
      </SegmentTemplate>
      <Representation id="v0" height="720" bandwidth="2400000"/>
    </AdaptationSet>
  </Period>
</MPD>`;

// ---------------------------------------------------------------------------

describe('url detection', () => {
	test('recognises manifests by extension', () => {
		assert.equal(mf.isHlsUrl('https://cdn/master.m3u8?x=1'), true);
		assert.equal(mf.isDashUrl('https://cdn/manifest.mpd'), true);
		assert.equal(mf.isManifestUrl('https://cdn/v.mp4'), false);
	});
});

describe('resolveUrl', () => {
	const base = 'https://cdn.example.com/hls/720/playlist.m3u8?token=abc';

	test('leaves absolute urls alone', () => {
		assert.equal(mf.resolveUrl(base, 'https://other/s.m4s'), 'https://other/s.m4s');
	});
	test('resolves a sibling filename', () => {
		assert.equal(
			mf.resolveUrl(base, 'seg0.m4s'),
			'https://cdn.example.com/hls/720/seg0.m4s',
		);
	});
	test('resolves a root-relative path', () => {
		assert.equal(
			mf.resolveUrl(base, '/v2/seg0.m4s'),
			'https://cdn.example.com/v2/seg0.m4s',
		);
	});
	test('resolves a parent-relative path', () => {
		assert.equal(
			mf.resolveUrl(base, '../init.mp4'),
			'https://cdn.example.com/hls/init.mp4',
		);
	});
});

describe('HLS master playlist', () => {
	const variants = mf.parseHlsMaster(HLS_MASTER, 'https://cdn/hls/master.m3u8');

	test('finds every variant', () => {
		assert.equal(variants.length, 3);
	});

	test('picks the highest resolution first, not the highest bitrate', () => {
		// Ranking on BANDWIDTH alone would promote a high-bitrate 480p stream
		// over a better 720p one.
		assert.equal(variants[0].height, 720);
		assert.equal(variants[1].height, 480);
		assert.equal(variants[2].height, 360);
	});

	test('resolves variant urls against the manifest', () => {
		assert.equal(variants[0].url, 'https://cdn/hls/720/playlist.m3u8');
	});

	test('parses a CODECS value containing commas', () => {
		// CODECS is quoted and comma-separated, so a naive attribute split breaks
		// every attribute after it.
		assert.equal(variants[0].codecs, 'avc1.4d401f,mp4a.40.2');
		assert.equal(variants[0].bandwidth, 2400000);
	});

	test('distinguishes master from media playlists', () => {
		assert.equal(mf.isMasterPlaylist(HLS_MASTER), true);
		assert.equal(mf.isMasterPlaylist(HLS_FMP4_MEDIA), false);
	});
});

describe('HLS media playlist', () => {
	const parsed = mf.parseHlsMedia(
		HLS_FMP4_MEDIA,
		'https://cdn/hls/720/playlist.m3u8',
	);

	test('extracts the init segment', () => {
		// Without EXT-X-MAP first, an fMP4 stream is unplayable.
		assert.equal(parsed.initUrl, 'https://cdn/hls/720/init.mp4');
	});

	test('extracts segments in playlist order', () => {
		assert.deepEqual(parsed.segments, [
			'https://cdn/hls/720/seg0.m4s',
			'https://cdn/hls/720/seg1.m4s',
			'https://cdn/hls/720/seg2.m4s',
		]);
	});

	test('sums the duration', () => {
		assert.equal(parsed.durationSec, 10.5);
	});

	test('flags transport-stream segments', () => {
		assert.equal(parsed.isTs, false);
		assert.equal(mf.parseHlsMedia(HLS_TS_MEDIA, 'https://cdn/p.m3u8').isTs, true);
	});
});

describe('DASH', () => {
	test('picks the highest representation and builds a padded template', () => {
		const { initUrl, segments } = mf.parseDash(
			DASH_VIDEO_ONLY,
			'https://cdn/dash/manifest.mpd',
		);
		assert.equal(initUrl, 'https://cdn/dash/init-v1.m4s');
		assert.equal(segments.length, 15); // 30s / 2s
		// $Number%05d$ must zero-pad, or every segment url 404s.
		assert.equal(segments[0], 'https://cdn/dash/seg-v1-00001.m4s');
		assert.equal(segments[14], 'https://cdn/dash/seg-v1-00015.m4s');
	});

	test('expands a SegmentTimeline including repeats', () => {
		const { segments } = mf.parseDash(DASH_TIMELINE, 'https://cdn/d/m.mpd');
		// S r="2" means the entry plus 2 repeats = 3, then one more = 4.
		assert.equal(segments.length, 4);
		assert.equal(segments[0], 'https://cdn/d/s-1.m4s');
		assert.equal(segments[3], 'https://cdn/d/s-4.m4s');
	});

	test('declines separate audio and video rather than saving a silent video', () => {
		// Joining these is muxing, not concatenation. Failing loudly is much
		// better than handing the user a video with no sound.
		assert.throws(
			() => mf.parseDash(DASH_SEPARATE_AUDIO, 'https://cdn/d/m.mpd'),
			(e) => e instanceof mf.UnsupportedManifestError && e.reason === 'separate-audio',
		);
	});

	test('parses an ISO-8601 presentation duration', () => {
		assert.equal(mf.mpdDurationSec('mediaPresentationDuration="PT0H1M30.5S"'), 90.5);
		assert.equal(mf.mpdDurationSec('mediaPresentationDuration="PT2H"'), 7200);
		assert.equal(mf.mpdDurationSec('<MPD/>'), 0);
	});
});

describe('resolveManifest', () => {
	const fetcher = (map) => async (u) => {
		const key = Object.keys(map).find((k) => u.includes(k));
		if (!key) throw new Error(`unexpected fetch: ${u}`);
		return map[key];
	};

	test('follows a master playlist to its best media playlist', async () => {
		const plan = await mf.resolveManifest('https://cdn/hls/master.m3u8', fetcher({
			'master.m3u8': HLS_MASTER,
			'720/playlist.m3u8': HLS_FMP4_MEDIA,
		}));

		assert.equal(plan.kind, 'hls');
		assert.equal(plan.height, 720);
		assert.equal(plan.count, 3);
		// The init segment must lead the list — it is what makes the rest decode.
		assert.equal(plan.urls.length, 4);
		assert.equal(plan.urls[0], 'https://cdn/hls/720/init.mp4');
	});

	test('handles a bare media playlist with no master', async () => {
		const plan = await mf.resolveManifest(
			'https://cdn/hls/720/playlist.m3u8',
			fetcher({ 'playlist.m3u8': HLS_FMP4_MEDIA }),
		);
		assert.equal(plan.count, 3);
		assert.equal(plan.urls[0], 'https://cdn/hls/720/init.mp4');
	});

	test('declines transport-stream playlists', async () => {
		// These concatenate into a valid stream, but Android will not index a
		// .ts into the gallery, so it would never reach the user.
		await assert.rejects(
			mf.resolveManifest('https://cdn/p.m3u8', fetcher({ 'p.m3u8': HLS_TS_MEDIA })),
			(e) => e instanceof mf.UnsupportedManifestError && e.reason === 'transport-stream',
		);
	});

	test('resolves a DASH manifest', async () => {
		const plan = await mf.resolveManifest(
			'https://cdn/dash/manifest.mpd',
			fetcher({ 'manifest.mpd': DASH_VIDEO_ONLY }),
		);
		assert.equal(plan.kind, 'dash');
		assert.equal(plan.count, 15);
		assert.equal(plan.urls.length, 16); // init + 15
	});

	test('propagates the separate-audio refusal', async () => {
		await assert.rejects(
			mf.resolveManifest(
				'https://cdn/d/m.mpd',
				fetcher({ 'm.mpd': DASH_SEPARATE_AUDIO }),
			),
			(e) => e.reason === 'separate-audio',
		);
	});
});
