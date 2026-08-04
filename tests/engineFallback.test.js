// ==========================================
// Engine fallback: trying a second HTTP client when the first returns junk.
//
// This exists because the two clients are not interchangeable in practice.
// TikTok's CDN answers expo-file-system with a ~500 byte body while returning
// the real video to react-native-blob-util for the identical url, headers and
// Range — the size probe (blob-util) reported 2.42 MB for a download (expo)
// that produced 502 bytes.
//
// Rather than hard-code a client per platform, the chain falls back whenever a
// result is implausibly small. The rules below are what keep that from either
// masking real failures or fighting a user who pressed cancel.
// ==========================================
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { loadSrc, installMocks, resetMocks } = require('./helpers/loadEsm');
const { createMockBlobUtil } = require('./helpers/mockBlobUtil');

function load() {
	resetMocks();
	installMocks({
		'react-native-blob-util': createMockBlobUtil().blobUtil,
		'expo-file-system/legacy': {
			createDownloadResumable: () => ({}),
			getInfoAsync: async () => ({ exists: false }),
			deleteAsync: async () => {},
		},
	});
	return loadSrc('downloads.js', { fresh: true });
}

/** A stand-in engine that resolves with a given size, or throws. */
const engine = (name, { size, throws, onRun } = {}) => ({
	name,
	make: () => ({
		promise: (async () => {
			onRun?.(name);
			if (throws) throw throws;
			return { size, path: '/docs/out.mp4', uri: 'file:///docs/out.mp4' };
		})(),
		pause() {},
		resume() {},
		cancel() {},
		isPaused: () => false,
	}),
});

const harness = () => {
	const patched = {};
	return {
		job: { id: 'j1' },
		patch: (_id, p) => Object.assign(patched, p),
		controllers: { current: new Map() },
		patched,
	};
};

describe('plausibleResult', () => {
	const dm = load();

	test('rejects an error-page-sized body', () => {
		assert.equal(dm.plausibleResult({ size: 502 }, null), false);
		assert.equal(dm.plausibleResult({ size: 0 }, null), false);
		assert.equal(dm.plausibleResult(null, null), false);
	});

	test('accepts a real video', () => {
		assert.equal(dm.plausibleResult({ size: 2_400_000 }, null), true);
	});

	test('holds the result to the size the probe promised', () => {
		// 502 bytes against an advertised 2.42 MB is not a short video, it is a
		// failure — and it is exactly what TikTok produced.
		assert.equal(
			dm.plausibleResult({ size: 502 }, { size: 2_420_000 }),
			false,
		);
		assert.equal(
			dm.plausibleResult({ size: 1_000_000 }, { size: 2_420_000 }),
			false,
		);
		assert.equal(
			dm.plausibleResult({ size: 2_420_000 }, { size: 2_420_000 }),
			true,
		);
	});

	test('tolerates rounding against the advertised size', () => {
		assert.equal(dm.plausibleResult({ size: 2_400_000 }, { size: 2_420_000 }), true);
	});
});

describe('smallResultMessage', () => {
	const dm = load();

	test('names the byte count so an error page is recognisable', () => {
		assert.match(dm.smallResultMessage({ size: 502 }, null), /502 bytes/);
	});

	test('distinguishes a truncated download from an error body', () => {
		assert.match(
			dm.smallResultMessage({ size: 1_000_000 }, { size: 2_420_000 }),
			/stopped early/i,
		);
	});
});

describe('runEngines', () => {
	beforeEach(() => resetMocks());

	test('uses the first engine when it works', async () => {
		const dm = load();
		const ran = [];
		const h = harness();

		const result = await dm.runEngines(
			[
				engine('expo', { size: 2_400_000, onRun: (n) => ran.push(n) }),
				engine('blob-util', { size: 2_400_000, onRun: (n) => ran.push(n) }),
			],
			h.job,
			null,
			h.patch,
			h.controllers,
		);

		assert.equal(result.size, 2_400_000);
		assert.deepEqual(ran, ['expo'], 'must not try the second client needlessly');
		assert.equal(h.patched.engine, 'expo');
	});

	test('falls back when the first returns an error-sized body', async () => {
		// The TikTok case.
		const dm = load();
		const ran = [];
		const h = harness();

		const result = await dm.runEngines(
			[
				engine('expo', { size: 502, onRun: (n) => ran.push(n) }),
				engine('blob-util', { size: 2_420_000, onRun: (n) => ran.push(n) }),
			],
			h.job,
			{ size: 2_420_000 },
			h.patch,
			h.controllers,
		);

		assert.equal(result.size, 2_420_000);
		assert.deepEqual(ran, ['expo', 'blob-util']);
		assert.equal(h.patched.engine, 'blob-util');
	});

	test('falls back when the first throws', async () => {
		const dm = load();
		const h = harness();

		const result = await dm.runEngines(
			[
				engine('expo', { throws: new Error('boom') }),
				engine('blob-util', { size: 2_400_000 }),
			],
			h.job,
			null,
			h.patch,
			h.controllers,
		);
		assert.equal(result.size, 2_400_000);
	});

	test('stops immediately when the user cancels', async () => {
		// Trying another client after someone taps cancel would be obviously
		// wrong — and would re-download the file they just stopped.
		const dm = load();
		const ran = [];
		const h = harness();

		await assert.rejects(
			dm.runEngines(
				[
					engine('expo', {
						throws: Object.assign(new Error('cancelled'), { name: 'Cancel' }),
						onRun: (n) => ran.push(n),
					}),
					engine('blob-util', { size: 2_400_000, onRun: (n) => ran.push(n) }),
				],
				h.job,
				null,
				h.patch,
				h.controllers,
			),
			/cancel/i,
		);

		assert.deepEqual(ran, ['expo'], 'cancellation must not trigger a fallback');
	});

	test('reports the last failure when every engine fails', async () => {
		const dm = load();
		const h = harness();

		await assert.rejects(
			dm.runEngines(
				[engine('expo', { size: 502 }), engine('blob-util', { size: 400 })],
				h.job,
				null,
				h.patch,
				h.controllers,
			),
			/400 bytes/,
		);
	});

	test('clears the controller between attempts', async () => {
		// A stale controller would let cancel() hit an engine that already lost.
		const dm = load();
		const h = harness();

		await dm.runEngines(
			[engine('expo', { size: 502 }), engine('blob-util', { size: 2_400_000 })],
			h.job,
			null,
			h.patch,
			h.controllers,
		);
		assert.equal(h.controllers.current.size, 0);
	});
});
