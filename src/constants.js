// ==========================================
// Central configuration, theme and ad units.
// ==========================================
import { Dimensions, Platform } from 'react-native';
import { TestIds } from 'react-native-google-mobile-ads';

export const { width: SCREEN_W } = Dimensions.get('window');

// Layout
export const H_PAD = 20;
export const GRID_GAP = 14;
export const CARD_W = (SCREEN_W - H_PAD * 2 - GRID_GAP) / 2;

// Shared app key sent as X-API-Key on every backend call.
export const API_KEY =
	'927327688aea823e9f43fe6955af9c7bb05b2def397bc4555203f2465aec2f3c';

// ==========================================
// Backend
// ==========================================
// Full base URL (with scheme). Debug builds hit your local dev server;
// release builds hit production through Cloudflare.
export const DEFAULT_HOST = __DEV__
	? 'http://192.168.100.12:8085' 
	: 'https://download.usesabu.com'; 

// Builds the extract endpoint from a base URL. Forgiving of a saved host that
// is missing its scheme: bare LAN IP → http, domain → https.
export const buildApiUrl = (host) => {
	let h = (host || DEFAULT_HOST).trim().replace(/\/+$/, '');
	if (!/^https?:\/\//i.test(h)) {
		h = /^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(h)
			? `http://${h}`
			: `https://${h}`;
	}
	return `${h}/api/v1/extract`;
};

// ==========================================
// Download engine
// ==========================================
// Parallel byte-range connections per file. 4 is the sweet spot: CDNs rarely
// throttle below that, and beyond it TCP setup cost eats the gain on the short
// files social platforms serve.
export const DOWNLOAD_CONNECTIONS = 4;

// How many files download at once. Each one opens DOWNLOAD_CONNECTIONS sockets,
// so 2 x 4 = 8 concurrent requests worst case.
export const MAX_PARALLEL_DOWNLOADS = 2;

// ==========================================================================
// In-page download bridge — OFF.
// ==========================================================================
// Has the WebView fetch the video itself and stream it to native in chunks.
// Built to reach TikTok's session-bound CDN, and superseded before it ever
// worked: a fetch() from the page to a media CDN is cross-origin, and those
// CDNs send no CORS headers because a <video> element doesn't need them.
// `credentials: 'include'` makes it strictly worse — with credentials a
// wildcard Allow-Origin is rejected outright.
//
// What actually solved TikTok was reading the WebView's real cookie jar (see
// cookies.js), so this sits third in the fallback chain contributing nothing
// but a doomed attempt on every genuine failure.
//
// Kept because the chunk protocol, backpressure and ordering guarantees are
// sound and tested — a same-origin CDN would work fine.
export const ENABLE_WEBVIEW_BRIDGE = false;

// ==========================================================================
// Parallel byte-range engine — OFF.
// ==========================================================================
// When true, downloads use the multi-connection engine in downloader.js. It is
// faster, still tested, and still maintained — but it kept the app close to
// Android's 256 MB Java heap ceiling while a WebView was also resident, and
// that produced OutOfMemoryError crashes mid-download on real devices.
//
// The default is the single-stream path in simpleDownloader.js: Expo's
// DownloadResumable, which is what shipped before the parallel engine and is
// known to work. Slower, and it works.
//
// Re-enable only with a heap reading to back it up — see the GC log recipe in
// tests/README.md.
export const ENABLE_PARALLEL_ENGINE = false;

// ==========================================================================
// Segmented streams (HLS / DASH) — OFF until the crash fixes are confirmed.
// ==========================================================================
// When true, a captured .m3u8 / .mpd is assembled on-device from its segments
// (see manifest.js) instead of being handed to the backend.
//
// This is behind a flag because it is not purely additive: it changes how
// Facebook, Twitter/X, Reddit and Instagram Stories are handled. Those paths
// should not shift underneath a build that is still being tested for the
// OutOfMemory and truncation fixes — one variable at a time.
//
// To enable: flip this to true, run `npm test`, rebuild.
export const ENABLE_SEGMENT_STREAMS = false;

// How long to wait for the in-page capture before falling back to the backend.
// The capture script reports a `mse`/`hls` signal the moment it sees DASH, and
// that jumps to the backend immediately, so this only covers silent failures.
export const BACKEND_FALLBACK_MS = 2200;

// Ad pacing
export const INTERSTITIAL_EVERY = 2; // interstitial on every Nth successful download
export const LIB_AD_EVERY_ROWS = 3; // in-feed banner after every N library rows

// Persistence keys
export const STORAGE_KEYS = {
	consent: '@vd_consent_v1',
	gallery: '@vd_gallery_v1',
	host: '@vd_host',
	connections: '@vd_connections',
	recent: '@vd_recent',
};

// AdMob unit IDs — TEST ids in development, your real unit ids in production.
export const INTERSTITIAL_AD_UNIT_ID = __DEV__
	? TestIds.INTERSTITIAL
	: Platform.OS === 'ios'
		? 'ca-app-pub-5117316644857484/4813266605'
		: 'ca-app-pub-5117316644857484/7842966656';

export const BANNER_AD_UNIT_ID = __DEV__
	? TestIds.BANNER
	: Platform.OS === 'ios'
		? 'ca-app-pub-5117316644857484/1234567890'
		: 'ca-app-pub-5117316644857484/0987654321';

export const APP_NAME = 'Video Downloader';

export const SUPPORTED_PLATFORMS = [
	'TikTok',
	'Instagram',
	'Facebook',
	'Twitter / X',
	'Threads',
	'Reddit',
	'Vimeo',
	'Pinterest',
];

export const DISCLAIMER =
	'This app helps you save media that you own or have explicit permission to ' +
	'download. You are solely responsible for complying with the Terms of Service ' +
	'of each website and with all applicable copyright laws. Do not download or ' +
	'redistribute content you do not have the rights to.';

// In-app privacy policy (shown locally, not linked to a website).
// Edit the contact line and any specifics before publishing.
export const PRIVACY_POLICY_TEXT = `${APP_NAME} — Privacy Policy

Last updated: 2026

1. Overview
${APP_NAME} is a personal media tool. It is designed to store as little
information as possible and to keep your data on your own device.

2. Information we store on your device
- Links you fetch and the media files you choose to save.
- Your app settings (server address, consent status).
This information is stored locally on your device and is not uploaded to us.
Removing an item, or uninstalling the app, deletes it.

3. Permissions
- Media/Storage: used only to save the files you choose to download into your
  gallery and to play them back.
- Network: used to contact the extraction server you configure and to download
  the media you request.

4. The extraction server
Links you fetch are sent to the server address configured in Settings so it can
locate the media. Point the app only at a server you trust.

5. Advertising
This app shows ads through Google AdMob. To serve ads, Google may collect and
process device identifiers and usage data in accordance with Google's own
privacy policy. Where required, the app requests non-personalized ads.

6. Content responsibility
${APP_NAME} does not host content. You are responsible for ensuring you have the
right to download and use any media you save, and for complying with the terms
of the sites you visit and with applicable copyright law.

7. Children
This app is not directed to children under 18.

8. Changes
We may update this policy; material changes will be reflected in the app.

9. Contact
Questions about this policy: your-email@example.com`;

// ==========================================
// Design system
// ==========================================
export const COLORS = {
	background: '#0d0d0f',
	surface: '#1a1a1f',
	surfaceHighlight: '#26262d',
	glassBg: 'rgba(30, 30, 34, 0.65)',
	primary: '#ecb2ff',
	primaryContainer: '#bd00ff',
	secondary: '#ff24e4',
	tertiary: '#00dbe9',
	success: '#22c55e',
	danger: '#ff5a76',
	textMain: '#ffffff',
	textDim: '#a39ca6',
	border: 'rgba(255, 255, 255, 0.06)',
};
