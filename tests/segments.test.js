// ==========================================
// Segment mode: assembling an HLS/DASH stream into one file.
//
// The failure this file exists to prevent is silent. Segments finish out of
// order under a worker pool, and a file written in completion order looks
// exactly like a correct one — right size, right segment count, plays for a
// second and then falls apart. So every assertion here is on the bytes.
// ==========================================
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { loadSrc, installMocks, resetMocks } = require('./helpers/loadEsm');
const { createMockBlobUtil } = require('./helpers/mockBlobUtil');

const DEST = '/docs/out.mp4';

/** Build N distinguishable segments plus an init segment. */
function makeStream(count, segBytes = 4096) {
	const init = Buffer.alloc(1024, 0xaa);
	const segments = [];
	for (let i = 0; i < count; i += 1) {
		// Each segment is filled with its own index, so a mis-ordered join shows
		// up as a specific wrong byte rather than a vague mismatch.
		segments.push(Buffer.alloc(segBytes, i & 0xff));
	}
	return {
		init,
		segments,
		expected: Buffer.concat([init, ...segments]),
		urls: [
			'https://cdn/s/init.mp4',
			...segments.map((_, i) => `https://cdn/s/seg${i}.m4s`),
		],
		bodies: segments.reduce(
			(acc, buf, i) => Object.assign(acc, { [`seg${i}.m4s`]: buf }),
			{ 'init.mp4': init },
		),
	};
}

function setup(stream, extra = {}) {
	resetMocks();
	const mock = createMockBlobUtil({
		size: 1,
		scenario: { bodies: stream.bodies, ...extra },
	});
	installMocks({ 'react-native-blob-util': mock.blobUtil });
	const dl = loadSrc('downloader.js', { fresh: true });
	return { mock, dl };
}

describe('segment assembly', () => {
	beforeEach(() => resetMocks());

	test('joins segments into a byte-identical file', async () => {
		const stream = makeStream(12);
		const { mock, dl } = setup(stream);

		const c = dl.startSegmentDownload({
			urls: stream.urls,
			headers: {},
			destPath: DEST,
			connections: 4,
		});
		const result = await c.promise;

		const got = mock.read(DEST);
		assert.equal(result.size, stream.expected.length);
		assert.ok(got.equals(stream.expected), 'assembled bytes must match exactly');
	});

	test('writes segments in list order, not completion order', async () => {
		// The worker pool finishes segments out of order by design. This is the
		// assertion that catches an append-as-they-land regression.
		const stream = makeStream(16);
		const { mock, dl } = setup(stream);

		const c = dl.startSegmentDownload({
			urls: stream.urls,
			headers: {},
			destPath: DEST,
			connections: 4,
		});
		await c.promise;

		const got = mock.read(DEST);
		// Byte at the start of segment i must equal i.
		for (let i = 0; i < 16; i += 1) {
			const at = stream.init.length + i * 4096;
			assert.equal(got[at], i & 0xff, `segment ${i} is out of place`);
		}
	});

	test('the init segment leads the file', async () => {
		const stream = makeStream(4);
		const { mock, dl } = setup(stream);

		await dl.startSegmentDownload({
			urls: stream.urls,
			headers: {},
			destPath: DEST,
			connections: 3,
		}).promise;

		const got = mock.read(DEST);
		assert.ok(
			got.subarray(0, stream.init.length).equals(stream.init),
			'an fMP4 stream is undecodable without its init segment first',
		);
	});

	test('reports segment counts rather than a byte percentage', async () => {
		// The byte total genuinely is not knowable until the last segment lands.
		// Reporting an estimated percentage is how segment downloaders end up
		// "finishing" at 80%.
		const stream = makeStream(8);
		const { dl } = setup(stream);
		const frames = [];

		await dl.startSegmentDownload({
			urls: stream.urls,
			headers: {},
			destPath: DEST,
			connections: 2,
			onProgress: (p) => frames.push(p),
		}).promise;

		assert.ok(frames.length > 0, 'expected progress frames');
		const mid = frames.find((f) => f.segmentsDone > 0 && f.segmentsDone < 9);
		if (mid) {
			assert.equal(mid.total, 0, 'byte total must be reported as unknown');
			assert.equal(mid.segmentsTotal, 9); // init + 8
		}

		const last = frames[frames.length - 1];
		assert.equal(last.percent, 1);
		assert.equal(last.segmentsDone, last.segmentsTotal);
	});

	test('respects the global concurrency cap', async () => {
		const stream = makeStream(20);
		const { mock, dl } = setup(stream);

		await dl.startSegmentDownload({
			urls: stream.urls,
			headers: {},
			destPath: DEST,
			connections: 8,
		}).promise;

		assert.ok(
			mock.peakConcurrent() <= 3,
			`peak concurrency was ${mock.peakConcurrent()}, cap is 3`,
		);
	});

	test('a single segment stream still works', async () => {
		const stream = makeStream(1);
		const { mock, dl } = setup(stream);

		await dl.startSegmentDownload({
			urls: stream.urls,
			headers: {},
			destPath: DEST,
			connections: 4,
		}).promise;

		assert.ok(mock.read(DEST).equals(stream.expected));
	});

	test('rejects an empty segment list rather than saving nothing', async () => {
		const { dl } = setup(makeStream(1));
		await assert.rejects(
			dl.startSegmentDownload({ urls: [], headers: {}, destPath: DEST }).promise,
			/No segments/i,
		);
	});
});

describe('segment cancellation', () => {
	beforeEach(() => resetMocks());

	test('cancel rejects and leaves nothing behind', async () => {
		const stream = makeStream(40);
		const { mock, dl } = setup(stream);

		const c = dl.startSegmentDownload({
			urls: stream.urls,
			headers: {},
			destPath: DEST,
			connections: 3,
		});
		setTimeout(() => c.cancel(), 20);
		await assert.rejects(c.promise);

		await new Promise((r) => setTimeout(r, 900));
		assert.equal(mock.files.has(DEST), false, 'no partial output');
		const leftovers = [...mock.files.keys()].filter((k) => k.startsWith('/cache/vd_seg'));
		assert.deepEqual(leftovers, [], `orphaned parts: ${leftovers.join(', ')}`);
	});
});
