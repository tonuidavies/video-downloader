// ==========================================
// Single-stream downloader (the default path).
//
// Thin by design — the heavy lifting is Expo's DownloadResumable, which is
// native and battle-tested. What is worth pinning is the wrapper around it:
// the controller contract the download manager relies on, and the checks that
// stop a truncated or empty response reaching the gallery.
// ==========================================
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { loadSrc, installMocks, resetMocks } = require('./helpers/loadEsm');
const { createMockBlobUtil } = require('./helpers/mockBlobUtil');

const DEST = '/docs/out.mp4';

/**
 * Stand-in for expo-file-system/legacy.
 *
 * @param {object} [opts]
 * @param {number} [opts.size]      bytes the "server" delivers
 * @param {number} [opts.steps]     progress callbacks before completion
 * @param {number} [opts.declared]  Content-Length the server claims
 * @param {Error}  [opts.failWith]
 */
function createFsMock({
	size = 5_000_000,
	steps = 5,
	declared,
	failWith,
	preexisting = null, // bytes of a stale file left at the destination
} = {}) {
	const files = new Map();
	const events = [];
	const declaredTotal = declared == null ? size : declared;

	const api = {
		createDownloadResumable(url, fileUri, options, onProgress) {
			events.push({ type: 'create', url, fileUri, headers: options?.headers });
			let cancelled = false;
			let paused = false;

			return {
				async downloadAsync() {
					for (let i = 1; i <= steps; i += 1) {
						// eslint-disable-next-line no-await-in-loop
						await new Promise((r) => setTimeout(r, 5));
						if (cancelled) throw new Error('cancelled');
						while (paused && !cancelled) {
							// eslint-disable-next-line no-await-in-loop
							await new Promise((r) => setTimeout(r, 5));
						}
						onProgress?.({
							totalBytesWritten: Math.floor((size / steps) * i),
							totalBytesExpectedToWrite: declaredTotal,
						});
					}
					if (failWith) throw failWith;
					files.set(fileUri, size);
					return { uri: fileUri };
				},
				async pauseAsync() {
					paused = true;
					events.push({ type: 'pause' });
					return {};
				},
				async resumeAsync() {
					paused = false;
					events.push({ type: 'resume' });
				},
				async cancelAsync() {
					cancelled = true;
					events.push({ type: 'cancel' });
				},
			};
		},
		async getInfoAsync(uri) {
			return files.has(uri)
				? { exists: true, size: files.get(uri) }
				: { exists: false, size: 0 };
		},
		async deleteAsync(uri) {
			files.delete(uri);
			events.push({ type: 'delete', uri });
		},
	};

	return { api, files, events, preexisting };
}

function setup(fsOpts) {
	resetMocks();
	const fsMock = createFsMock(fsOpts);
	// Seed a stale file at the destination when the test asks for one.
	if (fsMock.preexisting != null) {
		fsMock.files.set(`file://${DEST}`, fsMock.preexisting);
	}
	// downloader.js is imported for toUri/toPath, so it still needs its native
	// module even though no request goes through it here.
	installMocks({
		'expo-file-system/legacy': fsMock.api,
		'react-native-blob-util': createMockBlobUtil().blobUtil,
	});
	const dl = loadSrc('simpleDownloader.js', { fresh: true });
	return { fsMock, dl };
}

describe('single-stream download', () => {
	beforeEach(() => resetMocks());

	test('completes and reports the final size', async () => {
		const { dl } = setup({ size: 4_000_000 });
		const result = await dl.startSimpleDownload({
			url: 'https://cdn/v.mp4',
			headers: {},
			destPath: DEST,
		}).promise;

		assert.equal(result.size, 4_000_000);
		assert.equal(result.connections, 1);
		assert.equal(result.path, DEST);
	});

	test('converts the bare path to a file:// uri for expo', async () => {
		// expo-file-system speaks uris; blob-util speaks bare paths. Getting this
		// wrong writes to a path that silently never appears.
		const { fsMock, dl } = setup();
		await dl.startSimpleDownload({ url: 'https://cdn/v.mp4', destPath: DEST })
			.promise;

		const created = fsMock.events.find((e) => e.type === 'create');
		assert.equal(created.fileUri, `file://${DEST}`);
	});

	test('passes CDN headers through', async () => {
		const { fsMock, dl } = setup();
		await dl.startSimpleDownload({
			url: 'https://cdn/v.mp4',
			headers: { Referer: 'https://www.tiktok.com/' },
			destPath: DEST,
		}).promise;

		const created = fsMock.events.find((e) => e.type === 'create');
		assert.equal(created.headers.Referer, 'https://www.tiktok.com/');
	});

	test('deletes a leftover file before starting', async () => {
		// Expo appends to an existing file rather than replacing it, so a stale
		// partial from an earlier attempt would produce a corrupt, over-length
		// video. There must be a real stale file for this to exercise anything.
		const { fsMock, dl } = setup({ preexisting: 1_234_567 });
		await dl.startSimpleDownload({ url: 'https://cdn/v.mp4', destPath: DEST })
			.promise;

		const deleteAt = fsMock.events.findIndex((e) => e.type === 'delete');
		const createAt = fsMock.events.findIndex((e) => e.type === 'create');

		// Assert the delete HAPPENED first, then that it came first. Checking only
		// the ordering lets a missing delete pass, because findIndex returns -1
		// and -1 is less than every real index.
		assert.notEqual(deleteAt, -1, 'the stale file must be deleted');
		assert.notEqual(createAt, -1, 'the download must start');
		assert.ok(deleteAt < createAt, 'delete must precede the download');
	});

	test('reports progress ending at exactly 100%', async () => {
		const { dl } = setup({ size: 2_000_000, steps: 4 });
		const frames = [];
		await dl.startSimpleDownload({
			url: 'https://cdn/v.mp4',
			destPath: DEST,
			onProgress: (p) => frames.push(p),
		}).promise;

		const last = frames[frames.length - 1];
		assert.equal(last.percent, 1);
		assert.equal(last.received, 2_000_000);
		assert.equal(last.connections, 1);
	});

	test('emits downloading then done', async () => {
		const { dl } = setup();
		const statuses = [];
		await dl.startSimpleDownload({
			url: 'https://cdn/v.mp4',
			destPath: DEST,
			onStatus: (s) => statuses.push(s),
		}).promise;

		assert.deepEqual(statuses, ['downloading', 'done']);
	});
});

describe('truncation and failure', () => {
	beforeEach(() => resetMocks());

	test('rejects a file well short of the declared size', async () => {
		// The CDN promised 10 MB and delivered 5. Saving that would give the user
		// a video that plays halfway and stops.
		const { dl } = setup({ size: 5_000_000, declared: 10_000_000 });
		await assert.rejects(
			dl.startSimpleDownload({ url: 'https://cdn/v.mp4', destPath: DEST })
				.promise,
			/stopped early/i,
		);
	});

	test('accepts a trivially small shortfall', async () => {
		// Servers round; a 1% difference is not corruption.
		const { dl } = setup({ size: 9_950_000, declared: 10_000_000 });
		const result = await dl.startSimpleDownload({
			url: 'https://cdn/v.mp4',
			destPath: DEST,
		}).promise;
		assert.equal(result.size, 9_950_000);
	});

	test('rejects when no file is produced', async () => {
		const { dl } = setup({ failWith: new Error('network died') });
		await assert.rejects(
			dl.startSimpleDownload({ url: 'https://cdn/v.mp4', destPath: DEST })
				.promise,
			/network died/,
		);
	});

	test('cleans up the destination on failure', async () => {
		const { fsMock, dl } = setup({ failWith: new Error('network died') });
		await assert.rejects(
			dl.startSimpleDownload({ url: 'https://cdn/v.mp4', destPath: DEST })
				.promise,
		);
		assert.equal(fsMock.files.has(`file://${DEST}`), false);
	});
});

describe('controller contract', () => {
	beforeEach(() => resetMocks());

	test('exposes the same shape as the parallel engine', async () => {
		// The download manager drives either engine without knowing which.
		const { dl } = setup();
		const c = dl.startSimpleDownload({ url: 'https://cdn/v.mp4', destPath: DEST });

		for (const k of ['promise', 'pause', 'resume', 'cancel', 'isPaused']) {
			assert.ok(k in c, `controller is missing ${k}`);
		}
		await c.promise;
	});

	test('pause and resume reach the native task', async () => {
		const { fsMock, dl } = setup({ steps: 20 });
		const c = dl.startSimpleDownload({ url: 'https://cdn/v.mp4', destPath: DEST });

		setTimeout(() => c.pause(), 20);
		setTimeout(() => c.resume(), 60);
		await c.promise;

		assert.ok(fsMock.events.some((e) => e.type === 'pause'));
		assert.ok(fsMock.events.some((e) => e.type === 'resume'));
	});

	test('cancel rejects and removes the partial file', async () => {
		const { fsMock, dl } = setup({ steps: 40 });
		const c = dl.startSimpleDownload({ url: 'https://cdn/v.mp4', destPath: DEST });

		setTimeout(() => c.cancel(), 20);
		await assert.rejects(c.promise);

		assert.ok(fsMock.events.some((e) => e.type === 'cancel'));
		assert.equal(fsMock.files.has(`file://${DEST}`), false);
	});

	test('pause after completion is a no-op', async () => {
		const { dl } = setup();
		const c = dl.startSimpleDownload({ url: 'https://cdn/v.mp4', destPath: DEST });
		await c.promise;

		assert.doesNotThrow(() => {
			c.pause();
			c.resume();
		});
		assert.equal(c.isPaused(), false);
	});
});
