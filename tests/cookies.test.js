// ==========================================
// The real cookie jar.
//
// `document.cookie` cannot see HttpOnly cookies, and TikTok's session cookies
// are HttpOnly — so every native request so far has been missing exactly the
// credentials that matter. This reads the WebView's own store instead.
//
// The dependency is optional (it needs a rebuild to install), so the fallback
// path matters as much as the happy path: without the module the app must keep
// behaving exactly as it does today, not break.
// ==========================================
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { loadSrc, resetMocks } = require('./helpers/loadEsm');

const load = () => {
	resetMocks();
	return loadSrc('cookies.js', { fresh: true });
};

/** Shape @react-native-cookies/cookies returns from get(). */
const jarOf = (pairs) =>
	Object.fromEntries(
		Object.entries(pairs).map(([name, value]) => [name, { name, value }]),
	);

describe('serializeCookies', () => {
	const c = load();

	test('builds a Cookie header from the store shape', () => {
		assert.equal(
			c.serializeCookies(jarOf({ sessionid: 'abc', sid_tt: 'def' })),
			'sessionid=abc; sid_tt=def',
		);
	});

	test('accepts a plain name/value map too', () => {
		assert.equal(c.serializeCookies({ a: '1', b: '2' }), 'a=1; b=2');
	});

	test('skips empty values rather than emitting a bare name', () => {
		assert.equal(c.serializeCookies(jarOf({ a: '1', b: '' })), 'a=1');
	});

	test('survives junk', () => {
		assert.equal(c.serializeCookies(null), '');
		assert.equal(c.serializeCookies('nope'), '');
		assert.equal(c.serializeCookies({}), '');
	});
});

describe('cookieHeaderFor', () => {
	beforeEach(() => resetMocks());

	test('returns the full jar, HttpOnly included', async () => {
		const c = load();
		c.__setCookieManager({
			get: async () =>
				jarOf({ sessionid: 'httponly-value', tt_csrf: 'visible' }),
		});

		const header = await c.cookieHeaderFor('https://v16.tiktok.com/x');
		assert.match(header, /sessionid=httponly-value/);
		assert.match(header, /tt_csrf=visible/);
	});

	test('falls back to page cookies when the module is absent', async () => {
		// This is the state of the app until the dependency is installed. It has
		// to behave exactly as it does today, not throw.
		const c = load();
		c.__setCookieManager(null);
		assert.equal(await c.cookieHeaderFor('https://cdn/x', 'a=1'), 'a=1');
		assert.equal(await c.cookieHeaderFor('https://cdn/x'), '');
	});

	test('falls back when the store throws', async () => {
		const c = load();
		c.__setCookieManager({
			get: async () => {
				throw new Error('no such store');
			},
		});
		assert.equal(await c.cookieHeaderFor('https://cdn/x', 'a=1'), 'a=1');
	});

	test('falls back when the jar is empty', async () => {
		const c = load();
		c.__setCookieManager({ get: async () => ({}) });
		assert.equal(await c.cookieHeaderFor('https://cdn/x', 'a=1'), 'a=1');
	});

	test('asks the store for the media url, not the page url', async () => {
		// The store scopes cookies to the url's own domain, so this is what stops
		// an instagram.com session reaching a CDN on another domain. The privacy
		// rule we previously enforced by hand is now enforced by construction.
		const c = load();
		const asked = [];
		c.__setCookieManager({
			get: async (u) => {
				asked.push(u);
				return jarOf({ a: '1' });
			},
		});

		await c.cookieHeaderFor('https://v16.tiktok.com/video/tos/x');
		assert.deepEqual(asked, ['https://v16.tiktok.com/video/tos/x']);
	});
});

describe('withNativeCookies', () => {
	beforeEach(() => resetMocks());

	test('adds the jar without disturbing other headers', async () => {
		const c = load();
		c.__setCookieManager({ get: async () => jarOf({ sessionid: 'abc' }) });

		const out = await c.withNativeCookies(
			{ Referer: 'https://www.tiktok.com/', Range: 'bytes=0-' },
			'https://v16.tiktok.com/x',
		);
		assert.equal(out.Referer, 'https://www.tiktok.com/');
		assert.equal(out.Range, 'bytes=0-');
		assert.equal(out.Cookie, 'sessionid=abc');
	});

	test('replaces the page cookies it was given', async () => {
		// The page value is a strict subset — it cannot contain HttpOnly entries.
		const c = load();
		c.__setCookieManager({
			get: async () => jarOf({ sessionid: 'real', tt_csrf: 'x' }),
		});

		const out = await c.withNativeCookies(
			{ Cookie: 'tt_csrf=x' },
			'https://v16.tiktok.com/x',
		);
		assert.match(out.Cookie, /sessionid=real/);
	});

	test('never mutates the caller headers', async () => {
		// The engine fallback chain reuses this object across attempts, so a
		// mutation would leak one engine's cookies into the next.
		const c = load();
		c.__setCookieManager({ get: async () => jarOf({ a: '1' }) });

		const original = { Referer: 'https://x/' };
		const out = await c.withNativeCookies(original, 'https://cdn/x');
		assert.equal(original.Cookie, undefined);
		assert.notEqual(out, original);
	});

	test('is a no-op passthrough without the module', async () => {
		const c = load();
		c.__setCookieManager(null);
		const out = await c.withNativeCookies({ Referer: 'https://x/' }, 'https://cdn/x');
		assert.deepEqual(out, { Referer: 'https://x/' });
	});
});
