// ==========================================
// Download engine: planning and probing.
//
// The byte-exactness of an actual transfer is covered in engine.test.js; this
// file pins the arithmetic and the probe's negotiation with the CDN.
// ==========================================
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { loadSrc, installMocks, resetMocks } = require('./helpers/loadEsm');
const { createMockBlobUtil } = require('./helpers/mockBlobUtil');

const MB = 1024 * 1024;

function loadEngine(mock) {
	installMocks({ 'react-native-blob-util': mock.blobUtil });
	return loadSrc('downloader.js', { fresh: true });
}

describe('planChunks', () => {
	const dl = loadEngine(createMockBlobUtil());

	test('splits into exactly the requested number of chunks', () => {
		assert.equal(dl.planChunks(14421994, 4).length, 4);
		assert.equal(dl.planChunks(100 * MB, 8).length, 8);
	});

	test('covers every byte with no gap and no overlap', () => {
		const size = 14421994;
		const plan = dl.planChunks(size, 4);

		assert.equal(plan[0].start, 0);
		assert.equal(plan[plan.length - 1].end, size - 1);
		assert.equal(
			plan.every((c, i) => i === 0 || c.start === plan[i - 1].end + 1),
			true,
			'chunks must be contiguous',
		);
		assert.equal(
			plan.reduce((sum, c) => sum + (c.end - c.start + 1), 0),
			size,
			'chunk lengths must sum to the file size',
		);
	});

	test('gives the remainder to the last chunk', () => {
		// 10 MB over 3 connections divides unevenly; the last chunk absorbs the
		// leftover byte so nothing is dropped.
		const size = 10 * MB;
		const lengths = dl.planChunks(size, 3).map((c) => c.end - c.start + 1);

		assert.equal(lengths.reduce((a, b) => a + b, 0), size);
		assert.equal(lengths[0], lengths[1], 'leading chunks are equal');
		assert.equal(lengths[2], size - lengths[0] * 2, 'last absorbs the remainder');
	});

	test('collapses to a single chunk when the file is too small to split', () => {
		// More sockets than MIN_CHUNK_BYTES allows is pure connection churn.
		const plan = dl.planChunks(300 * 1024, 4);
		assert.equal(plan.length, 1);
		assert.equal(plan[0].start, 0);
		assert.equal(plan[0].end, 300 * 1024 - 1);
	});

	test('never returns zero chunks', () => {
		assert.equal(dl.planChunks(1, 4).length, 1);
		assert.equal(dl.planChunks(0, 4).length, 1);
	});
});

describe('toPath / toUri', () => {
	const dl = loadEngine(createMockBlobUtil());

	test('round-trips between bare paths and file:// uris', () => {
		assert.equal(dl.toPath('file:///docs/a.mp4'), '/docs/a.mp4');
		assert.equal(dl.toUri('/docs/a.mp4'), 'file:///docs/a.mp4');
		// expo-media-library needs the scheme; blob-util needs it gone.
		assert.equal(dl.toUri('file:///docs/a.mp4'), 'file:///docs/a.mp4');
	});
});

describe('probeRemote', () => {
	beforeEach(() => resetMocks());

	test('reads size and range support from HEAD', async () => {
		const mock = createMockBlobUtil({ size: 5 * MB });
		const dl = loadEngine(mock);

		const info = await dl.probeRemote('https://cdn/v.mp4', {});
		assert.equal(info.size, 5 * MB);
		assert.equal(info.acceptsRanges, true);
		assert.equal(mock.requests[0].method, 'HEAD');
	});

	test('falls back to a ranged GET when HEAD is blocked', async () => {
		// Plenty of media CDNs answer 405 to HEAD but honour Range on GET.
		const mock = createMockBlobUtil({ size: 5 * MB, scenario: { noHead: true } });
		const dl = loadEngine(mock);

		const info = await dl.probeRemote('https://cdn/v.mp4', {});
		assert.equal(info.size, 5 * MB, 'size comes from Content-Range');
		assert.equal(info.acceptsRanges, true);
		assert.equal(mock.requests.some((r) => r.method === 'GET'), true);
	});

	test('reports no range support when the CDN omits Accept-Ranges', async () => {
		const mock = createMockBlobUtil({ size: 5 * MB, scenario: { noRanges: true } });
		const dl = loadEngine(mock);

		const info = await dl.probeRemote('https://cdn/v.mp4', {});
		assert.equal(info.size, 5 * MB);
		assert.equal(info.acceptsRanges, false);
	});

	test('returns a safe empty result for a missing url', async () => {
		const dl = loadEngine(createMockBlobUtil());
		const info = await dl.probeRemote('', {});
		assert.equal(info.size, 0);
		assert.equal(info.acceptsRanges, false);
	});
});
