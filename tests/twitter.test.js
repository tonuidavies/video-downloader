// ==========================================
// X / Twitter resolution.
//
// X is the one platform that never puts a downloadable file on the wire. The
// page fetches HLS renditions — video and audio as SEPARATE files — and either
// one downloads successfully, giving the user a silent clip or a few KB of
// nothing. There is no error to catch downstream, which is what made this so
// hard to see: the app reported success.
//
// So the combined mp4 is requested directly. These tests pin the parts that
// fail silently: picking an audio track by accident, picking the m3u8 (which
// leads straight back to separate streams), or picking the lowest quality.
// ==========================================
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { loadSrc } = require('./helpers/loadEsm');

const tw = loadSrc('twitter.js');

describe('tweetIdFrom', () => {
	test('reads the id from every url shape X uses', () => {
		const cases = [
			['https://x.com/Karis/status/2084722524873453593', '2084722524873453593'],
			['https://twitter.com/Karis/status/123', '123'],
			['https://mobile.twitter.com/a/status/456?s=20', '456'],
			['https://x.com/a/status/789/photo/1', '789'],
			['https://x.com/a/statuses/321', '321'],
		];
		for (const [url, id] of cases) {
			assert.equal(tw.tweetIdFrom(url), id, url);
		}
	});

	test('returns null for anything else', () => {
		assert.equal(tw.tweetIdFrom('https://x.com/home'), null);
		assert.equal(tw.tweetIdFrom('https://facebook.com/a/status/1'), null);
		assert.equal(tw.tweetIdFrom(''), null);
	});
});

describe('syndicationToken', () => {
	test('is derived from the id, not random', () => {
		// Same id must always produce the same token, or the request is a
		// coin toss.
		assert.equal(tw.syndicationToken('123'), tw.syndicationToken('123'));
		assert.notEqual(tw.syndicationToken('123'), tw.syndicationToken('124'));
	});

	test('contains no dots or padding zeros', () => {
		const t = tw.syndicationToken('2084722524873453593');
		assert.equal(/[.]/.test(t), false);
		assert.ok(t.length > 0);
	});

	test('the url carries the id and the token', () => {
		const u = tw.syndicationUrl('999');
		assert.match(u, /id=999/);
		assert.match(u, /token=/);
	});
});

describe('bestVariant', () => {
	const mediaDetails = (variants) => ({
		mediaDetails: [{ type: 'video', video_info: { variants } }],
	});

	test('picks the highest-bitrate mp4', () => {
		const best = tw.bestVariant(
			mediaDetails([
				{
					bitrate: 632000,
					content_type: 'video/mp4',
					url: 'https://video.twimg.com/x/vid/640x360/low.mp4',
				},
				{
					bitrate: 2176000,
					content_type: 'video/mp4',
					url: 'https://video.twimg.com/x/vid/1280x720/high.mp4',
				},
			]),
		);
		assert.match(best.url, /high\.mp4/);
		assert.equal(best.height, 720);
	});

	test('never picks the m3u8', () => {
		// The HLS master leads back to separate video and audio tracks — the
		// exact problem this module exists to avoid.
		const best = tw.bestVariant(
			mediaDetails([
				{
					content_type: 'application/x-mpegURL',
					url: 'https://video.twimg.com/x/pl/master.m3u8',
				},
				{
					bitrate: 832000,
					content_type: 'video/mp4',
					url: 'https://video.twimg.com/x/vid/640x360/ok.mp4',
				},
			]),
		);
		assert.match(best.url, /ok\.mp4/);
	});

	test('rejects the m3u8 even when it would otherwise win', () => {
		// The previous case only passed because the mp4 happened to score
		// higher. If the filter is removed, nothing else stops an HLS master
		// being chosen — so the rejection has to be tested where it is the
		// ONLY thing standing in the way.
		const best = tw.bestVariant(
			mediaDetails([
				{
					bitrate: 9999999,
					content_type: 'application/x-mpegURL',
					url: 'https://video.twimg.com/x/pl/master.m3u8',
				},
				{
					bitrate: 832000,
					content_type: 'video/mp4',
					url: 'https://video.twimg.com/x/vid/640x360/ok.mp4',
				},
			]),
		);
		assert.match(best.url, /ok\.mp4/, 'a bitrate must never promote an m3u8');
	});

	test('falls back to resolution when no bitrate is given', () => {
		const best = tw.bestVariant(
			mediaDetails([
				{ content_type: 'video/mp4', url: 'https://cdn/vid/480x270/a.mp4' },
				{ content_type: 'video/mp4', url: 'https://cdn/vid/1920x1080/b.mp4' },
			]),
		);
		assert.match(best.url, /b\.mp4/);
	});

	test('handles the bare video.variants shape too', () => {
		const best = tw.bestVariant({
			video: {
				variants: [
					{ type: 'video/mp4', src: 'https://cdn/vid/1280x720/v.mp4' },
					{ type: 'application/x-mpegURL', src: 'https://cdn/pl/v.m3u8' },
				],
			},
		});
		assert.match(best.url, /v\.mp4/);
	});

	test('returns null when there is no video at all', () => {
		assert.equal(tw.bestVariant({}), null);
		assert.equal(tw.bestVariant({ mediaDetails: [{ type: 'photo' }] }), null);
	});
});

describe('resolveTweetVideo', () => {
	test('resolves a status url to one progressive file', async () => {
		const payload = {
			mediaDetails: [
				{
					video_info: {
						variants: [
							{
								bitrate: 2176000,
								content_type: 'video/mp4',
								url: 'https://video.twimg.com/x/vid/1280x720/high.mp4',
							},
						],
					},
				},
			],
		};
		const fetchImpl = async (url) => {
			assert.match(url, /cdn\.syndication\.twimg\.com/);
			return { ok: true, json: async () => payload };
		};
		const best = await tw.resolveTweetVideo(
			'https://x.com/a/status/123',
			fetchImpl,
		);
		assert.match(best.url, /high\.mp4/);
	});

	test('is a no-op on a non-status url', async () => {
		let called = false;
		const fetchImpl = async () => {
			called = true;
			return { ok: true, json: async () => ({}) };
		};
		assert.equal(
			await tw.resolveTweetVideo('https://x.com/home', fetchImpl),
			null,
		);
		assert.equal(called, false, 'must not fetch for a non-status url');
	});

	test('a failed request is not fatal', async () => {
		// Capture carries on; the page may still yield something usable.
		const boom = async () => {
			throw new Error('offline');
		};
		assert.equal(
			await tw.resolveTweetVideo('https://x.com/a/status/1', boom),
			null,
		);
		const notOk = async () => ({ ok: false });
		assert.equal(
			await tw.resolveTweetVideo('https://x.com/a/status/1', notOk),
			null,
		);
	});
});
