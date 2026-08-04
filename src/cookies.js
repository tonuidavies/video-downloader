// ==========================================
// The real cookie jar.
//
// `document.cookie` — which is all the capture script can read — cannot see
// HttpOnly cookies. TikTok's session cookies (`sessionid`, `sid_tt`) are
// HttpOnly, so every native request we have made so far has been missing
// exactly the credentials that matter, while the WebView had them all along.
//
// On Android the WebView writes to the app-global `android.webkit.CookieManager`,
// and @react-native-cookies/cookies reads that same store — HttpOnly included.
// No native code of our own required.
//
// The dependency is optional on purpose. It needs a rebuild to install, and
// this module must not break the bundle before that happens: without it we fall
// back to whatever the page could see, which is today's behaviour.
//
//     npx expo install @react-native-cookies/cookies
// ==========================================

let CookieManager = null;
try {
	// eslint-disable-next-line global-require, import/no-unresolved
	const mod = require('@react-native-cookies/cookies');
	CookieManager = mod?.default || mod || null;
} catch (e) {
	CookieManager = null;
}

/** Whether the native jar is available. Surfaced in Settings for diagnosis. */
export const hasNativeCookieJar = () => !!CookieManager;

/** For tests: swap the module without touching the require cache. */
export const __setCookieManager = (m) => {
	CookieManager = m;
};

/**
 * Serialise a cookie map into a `Cookie:` header value.
 * Accepts both `{name: {value}}` and `{name: 'value'}` shapes.
 */
export function serializeCookies(jar) {
	if (!jar || typeof jar !== 'object') return '';
	return Object.keys(jar)
		.map((name) => {
			const entry = jar[name];
			const value =
				entry && typeof entry === 'object' ? entry.value : entry;
			if (value == null || value === '') return null;
			// Prefer the cookie's own name field when present — some stores key by
			// something other than the name.
			const key = (entry && typeof entry === 'object' && entry.name) || name;
			return `${key}=${value}`;
		})
		.filter(Boolean)
		.join('; ');
}

/**
 * Every cookie the WebView would send for this url, HttpOnly included.
 *
 * Scoped by the store to the url's own domain, so unlike forwarding
 * `document.cookie` from the page this cannot leak an instagram.com session to
 * a CDN on another domain — the privacy rule we had to enforce by hand is now
 * enforced by construction.
 *
 * @param {string} url
 * @param {string} [fallback] page cookies, used when the native jar is absent
 * @returns {Promise<string>} a Cookie header value, possibly empty
 */
export async function cookieHeaderFor(url, fallback = '') {
	if (!CookieManager || !url) return fallback || '';
	try {
		const jar = await CookieManager.get(url, true);
		const header = serializeCookies(jar);
		return header || fallback || '';
	} catch (e) {
		return fallback || '';
	}
}

/**
 * Attach the full jar to a set of request headers.
 *
 * Returns a new object; never mutates the caller's headers, which are reused
 * across download attempts by the engine fallback chain.
 */
export async function withNativeCookies(headers = {}, url) {
	const cookie = await cookieHeaderFor(url, headers.Cookie || '');
	if (!cookie) return { ...headers };
	return { ...headers, Cookie: cookie };
}
