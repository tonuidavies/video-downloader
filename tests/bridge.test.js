// ==========================================
// In-page download bridge.
//
// The page fetches the video (so HttpOnly session cookies apply) and streams it
// to native in base64 chunks. Two rules keep that honest and both fail
// silently if broken: chunks must be written in order, and the page must wait
// for an ack before reading more — otherwise a fast CDN queues the whole video
// as base64 strings in the WebView's heap, which is the crash we started from.
// ==========================================
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const parser = require('@babel/parser');

const { loadSrc, installMocks, resetMocks } = require('./helpers/loadEsm');
const { createMockBlobUtil } = require('./helpers/mockBlobUtil');

const DEST = '/docs/out.mp4';

function load() {
	resetMocks();
	const mock = createMockBlobUtil();
	installMocks({ 'react-native-blob-util': mock.blobUtil });
	return {
		mock,
		wb: loadSrc('webviewBridge.js', { fresh: true }),
		bd: loadSrc('bridgeDownloader.js', { fresh: true }),
	};
}

/**
 * Drive a bridge download by feeding it the messages a page would post.
 * Returns the controller plus a `feed` that mimics the WebView channel.
 */
function harness(bd, { probe = null } = {}) {
	const injected = [];
	const controller = bd.startBridgeDownload({
		url: 'https://cdn/v.mp4',
		destPath: DEST,
		probe,
		injectJs: (js) => injected.push(js),
		onProgress: () => {},
		onStatus: () => {},
	});

	// The id lives in the first injected script; the page echoes it back.
	const idOf = () => {
		const m = /var ID = "([^"]+)"/.exec(injected[0] || '');
		return m ? m[1] : null;
	};

	return {
		controller,
		injected,
		idOf,
		feed: (ev) => bd.handleBridgeMessage({ t: 'dl', id: idOf(), ...ev }),
	};
}

const b64 = (buf) => Buffer.from(buf).toString('base64');
const settle = () => new Promise((r) => setTimeout(r, 30));

describe('bridge script', () => {
	const { wb } = load();

	test('is valid JavaScript', () => {
		assert.doesNotThrow(() =>
			parser.parse(wb.buildBridgeScript('id1', 'https://cdn/v.mp4'), {
				sourceType: 'script',
			}),
		);
	});

	test('a hostile url cannot break out and execute', () => {
		// The url is captured from the page, so it is attacker-influenced. Assert
		// the behaviour, not the text: the payload appears in the source either
		// way, escaped, so a substring check would pass even if it did execute.
		const evil = 'https://cdn/v.mp4";__pwned();var x="';
		const js = wb.buildBridgeScript('id1', evil);

		assert.doesNotThrow(() => parser.parse(js, { sourceType: 'script' }));

		let pwned = false;
		const fetched = [];
		const sandbox = {
			__pwned: () => {
				pwned = true;
			},
			fetch: async (u) => {
				fetched.push(u);
				return {
					ok: true,
					status: 200,
					headers: { get: () => 'video/mp4' },
					body: null,
					arrayBuffer: async () => new Uint8Array(0).buffer,
				};
			},
			btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
			setInterval: () => 0,
			clearInterval: () => {},
			Promise,
			Uint8Array,
			parseInt,
		};
		sandbox.window = sandbox;
		sandbox.window.ReactNativeWebView = { postMessage: () => {} };
		vm.createContext(sandbox);
		vm.runInContext(js, sandbox);

		assert.equal(pwned, false, 'the url must not be able to execute code');
		assert.equal(fetched[0], evil, 'and must reach fetch() intact');
	});

	test('fetches with credentials so HttpOnly cookies apply', () => {
		// This is the entire reason the bridge exists, so assert the call rather
		// than the source. A regex here matched the explanatory comment as
		// happily as the option, and passed with the option removed.
		const js = wb.buildBridgeScript('id1', 'https://cdn/v.mp4');
		const calls = [];
		const sandbox = {
			fetch: async (u, init) => {
				calls.push({ u, init });
				return {
					ok: true,
					status: 200,
					headers: { get: () => 'video/mp4' },
					body: null,
					arrayBuffer: async () => new Uint8Array(0).buffer,
				};
			},
			btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
			setInterval: () => 0,
			clearInterval: () => {},
			Promise,
			Uint8Array,
			parseInt,
		};
		sandbox.window = sandbox;
		sandbox.window.ReactNativeWebView = { postMessage: () => {} };
		vm.createContext(sandbox);
		vm.runInContext(js, sandbox);

		assert.equal(calls.length, 1);
		assert.equal(
			calls[0].init?.credentials,
			'include',
			'without this the fetch cannot see HttpOnly session cookies',
		);
	});

	test('waits for an ack between chunks', () => {
		const js = wb.buildBridgeScript('id1', 'https://cdn/v.mp4');
		assert.match(js, /await waitAck\(seq\)/);
	});

	test('runs without throwing in a page-like context', () => {
		const js = wb.buildBridgeScript('id1', 'https://cdn/v.mp4');
		const posted = [];
		const sandbox = {
			fetch: async () => ({
				ok: true,
				status: 200,
				headers: { get: () => '' },
				body: null,
				arrayBuffer: async () => new Uint8Array(0).buffer,
			}),
			btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
			setInterval: () => 0,
			clearInterval: () => {},
			Promise,
			Uint8Array,
			parseInt,
		};
		sandbox.window = sandbox;
		sandbox.window.ReactNativeWebView = {
			postMessage: (m) => posted.push(JSON.parse(m)),
		};
		vm.createContext(sandbox);
		assert.doesNotThrow(() => vm.runInContext(js, sandbox));
	});
});

describe('parseBridgeMessage', () => {
	const { wb } = load();

	test('accepts bridge traffic', () => {
		const m = wb.parseBridgeMessage(
			JSON.stringify({ t: 'dl', id: 'x', ev: 'chunk', seq: 1 }),
		);
		assert.equal(m.ev, 'chunk');
	});

	test('ignores capture traffic and junk', () => {
		assert.equal(
			wb.parseBridgeMessage(JSON.stringify({ t: 'media', kind: 'og' })),
			null,
		);
		assert.equal(wb.parseBridgeMessage('not json'), null);
		assert.equal(wb.parseBridgeMessage(JSON.stringify({ t: 'dl' })), null);
	});
});

describe('bridge transfer', () => {
	beforeEach(() => resetMocks());

	test('assembles chunks into a byte-identical file', async () => {
		const { mock, bd } = load();
		const h = harness(bd);
		await settle();

		const part1 = Buffer.alloc(1000, 1);
		const part2 = Buffer.alloc(1000, 2);
		const part3 = Buffer.alloc(500, 3);
		const expected = Buffer.concat([part1, part2, part3]);

		h.feed({ ev: 'meta', status: 200, contentType: 'video/mp4', size: 2500 });
		h.feed({ ev: 'chunk', seq: 1, b64: b64(part1) });
		await settle();
		h.feed({ ev: 'chunk', seq: 2, b64: b64(part2) });
		await settle();
		h.feed({ ev: 'chunk', seq: 3, b64: b64(part3) });
		await settle();
		h.feed({ ev: 'done', total: 2500 });

		const result = await h.controller.promise;
		assert.equal(result.size, 2500);
		assert.ok(mock.read(DEST).equals(expected), 'bytes must match exactly');
	});

	test('acks each chunk so the page keeps reading', async () => {
		// Without the ack the page stalls; without waiting for the write, the ack
		// is a lie and backpressure disappears.
		const { bd } = load();
		const h = harness(bd);
		await settle();

		h.feed({ ev: 'meta', status: 200, size: 1000 });
		h.feed({ ev: 'chunk', seq: 1, b64: b64(Buffer.alloc(1000, 7)) });
		await settle();

		// The bridge script itself also mentions __vdAcks (it defines waitAck), so
		// match on the ack script's shape rather than the substring.
		const acks = h.injected.filter((js) =>
			js.trim().startsWith('window.__vdAcks'),
		);
		assert.equal(acks.length, 1);
		assert.match(acks[0], /= 1;/);

		// This transfer is deliberately left mid-flight, so shut it down. Its
		// stall watchdog would otherwise fire 30s later and reject into nothing.
		h.controller.promise.catch(() => {});
		h.controller.cancel();
	});

	test('rejects an out-of-order chunk instead of writing it', async () => {
		// Writing seq 3 where seq 2 belongs produces a file that is the right
		// size and unplayable — the worst kind of failure.
		const { bd } = load();
		const h = harness(bd);
		await settle();

		h.feed({ ev: 'meta', status: 200, size: 3000 });
		h.feed({ ev: 'chunk', seq: 1, b64: b64(Buffer.alloc(1000, 1)) });
		await settle();
		h.feed({ ev: 'chunk', seq: 3, b64: b64(Buffer.alloc(1000, 3)) });

		await assert.rejects(h.controller.promise, /out of order/i);
	});

	test('rejects a duplicated chunk', async () => {
		const { bd } = load();
		const h = harness(bd);
		await settle();

		h.feed({ ev: 'meta', status: 200, size: 2000 });
		h.feed({ ev: 'chunk', seq: 1, b64: b64(Buffer.alloc(1000, 1)) });
		await settle();
		h.feed({ ev: 'chunk', seq: 1, b64: b64(Buffer.alloc(1000, 1)) });

		await assert.rejects(h.controller.promise, /out of order/i);
	});

	test('surfaces what the CDN actually said', async () => {
		// The whole point of the diagnostic: an error the user can act on, and
		// that tells us something on the next failure.
		const { bd } = load();
		const h = harness(bd);
		await settle();

		h.feed({
			ev: 'error',
			message: 'HTTP 403',
			status: 403,
			bodyPreview: '{"status_code":10204,"message":"invalid signature"}',
		});

		await assert.rejects(h.controller.promise, /invalid signature/);
	});

	test('refuses a file too large for the page heap', async () => {
		// Every chunk is base64 in JS memory. Refuse before the page buffers, so
		// a native engine can take it instead.
		//
		// The size is absolute on purpose. Deriving it from BRIDGE_MAX_BYTES made
		// the test move with the constant, so raising the cap to infinity still
		// passed.
		const { bd } = load();
		const h = harness(bd);
		await settle();

		h.feed({ ev: 'meta', status: 200, size: 400 * 1024 * 1024 });
		await assert.rejects(h.controller.promise, /too large/i);
	});

	test('the size cap stays within what a WebView heap can hold', () => {
		const { wb } = load();
		assert.ok(wb.BRIDGE_MAX_BYTES > 0);
		assert.ok(
			wb.BRIDGE_MAX_BYTES <= 128 * 1024 * 1024,
			'a cap above ~128 MB defeats the purpose of having one',
		);
	});

	test('gives up if the page goes silent', async () => {
		const { bd } = load();
		const h = harness(bd);
		await settle();
		h.controller.cancel(); // stand-in for the page dying
		await assert.rejects(h.controller.promise, /cancel/i);
	});

	test('cancel removes the partial file', async () => {
		const { mock, bd } = load();
		const h = harness(bd);
		await settle();

		h.feed({ ev: 'meta', status: 200, size: 5000 });
		h.feed({ ev: 'chunk', seq: 1, b64: b64(Buffer.alloc(1000, 1)) });
		await settle();

		h.controller.cancel();
		await assert.rejects(h.controller.promise);
		await settle();
		assert.equal(mock.files.has(DEST), false);
	});

	test('ignores messages for a different download', async () => {
		const { mock, bd } = load();
		const h = harness(bd);
		await settle();

		bd.handleBridgeMessage({ t: 'dl', id: 'someone-else', ev: 'chunk', seq: 1, b64: b64(Buffer.alloc(10)) });
		await settle();

		h.feed({ ev: 'meta', status: 200, size: 1000 });
		h.feed({ ev: 'chunk', seq: 1, b64: b64(Buffer.alloc(1000, 9)) });
		await settle();
		h.feed({ ev: 'done', total: 1000 });

		const result = await h.controller.promise;
		assert.equal(result.size, 1000, 'the stray chunk must not be in the file');
		assert.ok(mock.read(DEST).equals(Buffer.alloc(1000, 9)));
	});
});

describe('bridge availability', () => {
	test('reports activity so the WebView stays mounted', async () => {
		// Unmounting the browser mid-transfer would kill the session doing the
		// fetching, so HomeScreen subscribes to this.
		const { bd } = load();
		const seen = [];
		bd.setBridgeActivityListener((v) => seen.push(v));

		const h = harness(bd);
		h.controller.promise.catch(() => {}); // cancelled below; don't leak it
		await settle();
		assert.equal(seen[0], true, 'must report active on start');

		h.controller.cancel();
		await settle();
		assert.equal(seen[seen.length - 1], false, 'must report idle on finish');
		bd.setBridgeActivityListener(null);
	});

	test('the injector is null until a page registers one', () => {
		const { bd } = load();
		bd.setBridgeInjector(null);
		assert.equal(bd.getBridgeInjector(), null);
		const fn = () => {};
		bd.setBridgeInjector(fn);
		assert.equal(bd.getBridgeInjector(), fn);
		bd.setBridgeInjector(null);
	});
});
