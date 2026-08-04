// ==========================================
// Byte-exactness of the segmented engine.
//
// This is the most important file in the suite. Every failure mode here is
// silent on-device: you get a file that plays for a few seconds and then
// breaks, with no error anywhere. The fake CDN serves a deterministic byte
// pattern so any misassembly shows up as an exact mismatch.
//
// The scenarios mirror real CDN behaviour we have actually hit:
//   * pause/resume where the native writer keeps appending after cancel()
//   * a CDN that advertises Accept-Ranges and then ignores Range
//   * a CDN that serves a different window than the one requested
// ==========================================
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { loadSrc, installMocks, resetMocks } = require('./helpers/loadEsm');
const { createMockBlobUtil } = require('./helpers/mockBlobUtil');

const MB = 1024 * 1024;
const SIZE = 5 * MB;
const DEST = '/docs/out.mp4';

function setup(scenario = {}, size = SIZE) {
	resetMocks();
	const mock = createMockBlobUtil({ size, scenario });
	installMocks({ 'react-native-blob-util': mock.blobUtil });
	const dl = loadSrc('downloader.js', { fresh: true });
	return { mock, dl };
}

/** Asserts the file on disk is byte-identical to what the CDN served. */
function assertIntact(mock, result) {
	const got = mock.read(DEST);
	assert.ok(got, 'the destination file should exist');
	assert.equal(result.size, mock.origin.length, 'reported size');
	assert.equal(got.length, mock.origin.length, 'file length on disk');

	if (!got.equals(mock.origin)) {
		const at = [...got].findIndex((b, i) => b !== mock.origin[i]);
		assert.fail(`file differs from origin at byte ${at}`);
	}
}

const probe = { size: SIZE, acceptsRanges: true, mimeType: 'video/mp4' };

describe('clean transfers', () => {
	beforeEach(() => resetMocks());

	test('4 parallel connections assemble a byte-identical file', async () => {
		const { mock, dl } = setup();
		const c = dl.startSegmentedDownload({
			url: 'https://cdn/v.mp4',
			headers: {},
			destPath: DEST,
			connections: 4,
			probe,
		});
		const result = await c.promise;

		assertIntact(mock, result);
		assert.equal(result.connections, 4);
	});

	test('a single connection also works', async () => {
		const { mock, dl } = setup();
		const c = dl.startSegmentedDownload({
			url: 'https://cdn/v.mp4',
			headers: {},
			destPath: DEST,
			connections: 1,
			probe,
		});
		assertIntact(mock, await c.promise);
	});

	test('a small file is not split', async () => {
		const small = 200 * 1024;
		const { mock, dl } = setup({}, small);
		const c = dl.startSegmentedDownload({
			url: 'https://cdn/v.mp4',
			headers: {},
			destPath: DEST,
			connections: 4,
			probe: { size: small, acceptsRanges: true },
		});
		const result = await c.promise;

		assertIntact(mock, result);
		assert.equal(result.connections, 1, 'below the split threshold');
	});

	test('never opens more concurrent requests than the global cap', async () => {
		// Each open request is an HTTP/2 stream, and OkHttp gives every stream a
		// 16 MB flow-control window for data that has arrived but not yet been
		// drained. Two queued downloads at 4 connections each is 8 streams — up
		// to 128 MB of receive buffers on a 256 MB heap, which is what produced
		// the OutOfMemoryError in Http2Stream.receiveData.
		const { mock, dl } = setup();

		const jobs = [0, 1].map((i) =>
			dl.startSegmentedDownload({
				url: 'https://cdn/v.mp4',
				headers: {},
				destPath: `/docs/out_${i}.mp4`,
				connections: 4,
				probe,
			}),
		);
		await Promise.all(jobs.map((j) => j.promise));

		assert.ok(
			mock.peakConcurrent() <= 3,
			`peak concurrency was ${mock.peakConcurrent()}, cap is 3`,
		);
	});

	test('reports progress that reaches exactly 100%', async () => {
		const { dl } = setup();
		const frames = [];
		const c = dl.startSegmentedDownload({
			url: 'https://cdn/v.mp4',
			headers: {},
			destPath: DEST,
			connections: 4,
			probe,
			onProgress: (p) => frames.push(p),
		});
		await c.promise;

		const last = frames[frames.length - 1];
		assert.equal(last.percent, 1, 'must not stick at 99%');
		assert.equal(last.received, SIZE);
		assert.ok(
			frames.every((f) => f.received <= f.total || f.total === 0),
			'received must never exceed total',
		);
	});
});

describe('pause and resume', () => {
	beforeEach(() => resetMocks());

	// react-native-blob-util rejects the JS promise synchronously and only then
	// asks native to stop, so the writer keeps appending afterwards. If the
	// engine resumed from the file's *current* size it would re-request bytes
	// already on disk and write them twice. It records the measured length and
	// trims at merge time instead.
	for (const overrun of [64 * 1024, 512 * 1024]) {
		test(`survives a ${overrun / 1024} KB writer overrun after cancel`, async () => {
			const { mock, dl } = setup({
				overrunBytes: overrun,
				// Land the overrun AFTER the engine's settle-and-measure window —
				// that is the only gap where the recorded length can disagree with
				// the file, and it is exactly the case that used to corrupt.
				overrunDelayMs: 400,
			});

			const c = dl.startSegmentedDownload({
				url: 'https://cdn/v.mp4',
				headers: {},
				destPath: DEST,
				connections: 4,
				probe,
			});

			setTimeout(() => c.pause(), 20);
			setTimeout(() => c.resume(), 520);

			assertIntact(mock, await c.promise);
		});
	}

	test('emits a paused status and stops reporting speed', async () => {
		const { dl } = setup({ overrunBytes: 0 });
		const statuses = [];
		const c = dl.startSegmentedDownload({
			url: 'https://cdn/v.mp4',
			headers: {},
			destPath: DEST,
			connections: 4,
			probe,
			onStatus: (s) => statuses.push(s),
		});

		setTimeout(() => c.pause(), 20);
		setTimeout(() => c.resume(), 300);
		await c.promise;

		assert.ok(statuses.includes('paused'), `saw: ${statuses.join(', ')}`);
		assert.ok(statuses.includes('downloading'));
		assert.ok(statuses.includes('done'));
	});

	test('resume after completion is a no-op (no orphaned ticker)', async () => {
		const { dl } = setup();
		const c = dl.startSegmentedDownload({
			url: 'https://cdn/v.mp4',
			headers: {},
			destPath: DEST,
			connections: 2,
			probe,
		});
		await c.promise;

		const before = process._getActiveHandles?.().length ?? 0;
		c.resume();
		c.pause();
		await new Promise((r) => setTimeout(r, 120));
		const after = process._getActiveHandles?.().length ?? 0;

		assert.ok(after <= before, 'resume() after finish must not start an interval');
	});
});

describe('misbehaving CDNs', () => {
	beforeEach(() => resetMocks());

	test('recovers when the CDN advertises ranges then ignores them', async () => {
		// Answering 200 to every ranged GET means each chunk holds a full copy.
		// Assembling those would silently produce garbage, so the engine must
		// abandon the parallel plan and retry as one stream.
		const { mock, dl } = setup({ ignoreRange: true });
		const c = dl.startSegmentedDownload({
			url: 'https://cdn/v.mp4',
			headers: {},
			destPath: DEST,
			connections: 4,
			probe,
		});
		const result = await c.promise;

		assertIntact(mock, result);
		assert.equal(result.connections, 1, 'must fall back to a single stream');
	});

	test('rejects a response that serves a different window than requested', async () => {
		// A CDN that clamps or shifts the range would misassemble the file. We
		// trust Content-Range over our own bookkeeping and bail out.
		const { dl } = setup({ shiftContentRange: 512 });
		const c = dl.startSegmentedDownload({
			url: 'https://cdn/v.mp4',
			headers: {},
			destPath: DEST,
			connections: 4,
			probe,
		});

		// It escalates to the single-stream retry, which is unranged and fine.
		const result = await c.promise;
		assert.equal(result.connections, 1);
	});

	test('recovers from a CDN that closes the connection mid-chunk', async () => {
		// This is the "Download interrupted." case. blob-util requires
		// bytesDownloaded === contentLength exactly, so an early close rejects.
		// The engine must bank the partial bytes and re-request only the
		// remainder — discarding them meant every retry restarted from byte
		// zero and the download failed having made no progress at all.
		const { mock, dl } = setup({
			truncateAfterFraction: 0.4,
			truncateTimes: 3,
		});

		const c = dl.startSegmentedDownload({
			url: 'https://cdn/v.mp4',
			headers: {},
			destPath: DEST,
			connections: 4,
			probe,
		});

		assertIntact(mock, await c.promise);
	});

	test('resumes from an offset rather than restarting after truncation', async () => {
		const { mock, dl } = setup({
			truncateAfterFraction: 0.25,
			truncateTimes: 8,
		});

		const c = dl.startSegmentedDownload({
			url: 'https://cdn/v.mp4',
			headers: {},
			destPath: DEST,
			connections: 4,
			probe,
		});
		assertIntact(mock, await c.promise);

		// A resumed request starts partway into a chunk, i.e. at an offset that
		// is not one of the four plan boundaries.
		const planStarts = new Set(dl.planChunks(SIZE, 4).map((p) => p.start));
		const resumed = mock.requests.filter(
			(r) => r.method === 'GET' && r.start > 0 && !planStarts.has(r.start),
		);
		assert.ok(
			resumed.length > 0,
			'expected at least one request resuming mid-chunk',
		);
	});

	test('an assembled file that misses the expected size is rejected', async () => {
		// Defence in depth: if anything upstream misassembles the file, the final
		// length check must catch it rather than shipping it to the gallery.
		// Here the CDN serves more than the probe advertised.
		const { dl } = setup();
		const c = dl.startSegmentedDownload({
			url: 'https://cdn/v.mp4',
			headers: {},
			destPath: DEST,
			connections: 4,
			probe: { size: SIZE - 8192, acceptsRanges: false },
		});

		await assert.rejects(c.promise, /Assembled file is .* expected/i);
	});

	test('a range that runs past the end of the file fails rather than truncating', async () => {
		const { dl } = setup();
		const c = dl.startSegmentedDownload({
			url: 'https://cdn/v.mp4',
			headers: {},
			destPath: DEST,
			connections: 4,
			probe: { size: SIZE + 4 * MB, acceptsRanges: true },
		});

		await assert.rejects(c.promise);
	});
});

describe('cancellation', () => {
	beforeEach(() => resetMocks());

	test('rejects and leaves no partial file behind', async () => {
		const { mock, dl } = setup();
		const c = dl.startSegmentedDownload({
			url: 'https://cdn/v.mp4',
			headers: {},
			destPath: DEST,
			connections: 4,
			probe,
		});

		setTimeout(() => c.cancel(), 25);
		await assert.rejects(c.promise);

		// Deferred cleanup: native writers need a moment to release handles.
		await new Promise((r) => setTimeout(r, 900));

		assert.equal(mock.files.has(DEST), false, 'no half-written output');
		const leftovers = [...mock.files.keys()].filter((k) => k.startsWith('/cache/vd_parts'));
		assert.deepEqual(leftovers, [], `orphaned part files: ${leftovers.join(', ')}`);
	});
});
