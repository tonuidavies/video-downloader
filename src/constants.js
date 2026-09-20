// ==========================================
// Central configuration, theme and ad units.
// ==========================================
import { Dimensions, Platform } from 'react-native';
import { TestIds } from 'react-native-google-mobile-ads';

export const { width: SCREEN_W } = Dimensions.get('window');

// Layout
export const H_PAD = 20;
export const GRID_GAP = 14;

// Finished grid: three columns rather than two. Smaller tiles mean a row of
// videos AND a native ad both fit above the fold, instead of the ad only
// appearing after a scroll.
export const LIBRARY_COLUMNS = 3;
export const CARD_W =
	(SCREEN_W - H_PAD * 2 - GRID_GAP * (LIBRARY_COLUMNS - 1)) / LIBRARY_COLUMNS;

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
//
// ---------------------------------------------------------------------------
// Back ON.
// ---------------------------------------------------------------------------
// The paragraph above is my reasoning for switching it off, and it is only
// half right. CORS blocks a cross-origin fetch *when the CDN sends no
// Access-Control-Allow-Origin* — several of these do send one, and the ones
// that don't simply make this engine fail, which costs nothing because it
// runs last, after every native attempt.
//
// It is on because it is the one path that fetches with the page's own
// session, from the page's own origin, with HttpOnly cookies applied by the
// browser rather than reconstructed by us. That is a genuinely different
// request from anything the native side can make.
export const ENABLE_WEBVIEW_BRIDGE = true;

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
// Segmented streams (HLS / DASH) — OFF. Leave it off.
// ==========================================================================
// When true, a captured .m3u8 / .mpd is assembled on-device from its segments
// (see manifest.js) instead of being handed to the backend.
//
// It was switched on once, on the theory that Facebook/X/Pinterest failing
// with "Cannot reach the server" meant they should never have been asking a
// server in the first place. That made things worse: Threads, which had been
// working, broke too. On-device assembly is genuinely not ready for real
// platform manifests — separate audio/video streams need a muxer this app
// doesn't have, and the parser has never been run against a live Facebook or
// X manifest, only synthetic ones in tests.
//
// So manifests go to the backend. That is a real dependency for those
// platforms, not a temporary one, and it is the state in which all of them
// were last confirmed working end to end.
//
// Before flipping this again: test one live manifest per platform on a device
// and check what manifest.js actually returns. Unit tests passing means
// nothing here — they run against manifests this repo wrote itself.
export const ENABLE_SEGMENT_STREAMS = false;

// How long to wait for the in-page capture before falling back to the backend.
// The capture script reports a `mse`/`hls` signal the moment it sees DASH, and
// that jumps to the backend immediately, so this only covers silent failures.
export const BACKEND_FALLBACK_MS = 2200;

// Ad pacing
export const INTERSTITIAL_EVERY = 2; // interstitial on every Nth successful download
// After every 2 rows, so at three columns an ad is on screen the moment the
// tab opens rather than only after a scroll.
export const LIB_AD_EVERY_ROWS = 2;

// Persistence keys
export const STORAGE_KEYS = {
	consent: '@vd_consent_v1',
	gallery: '@vd_gallery_v1',
	host: '@vd_host',
	connections: '@vd_connections',
	recent: '@vd_recent',
	rating: '@vd_rating_v1',
};

/*
	App Store numeric ID, for the "Rate Stash" link in Settings.

	The in-app prompt (StoreReview) cannot be relied on: iOS silently ignores
	it once a user has seen three in twelve months, and gives no callback to
	say so. The Settings row is the escape hatch - it always works, because it
	just opens the store page.
*/
export const APP_STORE_ID = '6814085223';
export const APP_STORE_REVIEW_URL =
	`https://apps.apple.com/app/id${APP_STORE_ID}?action=write-review`;

// ==========================================================================
// AdMob
// ==========================================================================
// Real unit ids per platform; Google's test ids in development. Never ship a
// build serving real ads to yourself — AdMob treats that as invalid traffic and
// it is a common way to get an account suspended.
//
// The banner ids here were placeholders (…/1234567890) and would simply never
// have filled.
//
// ---------------------------------------------------------------------------
// iOS: publisher 7661654193288174, AdMob app "Downloader"
//      ca-app-pub-7661654193288174~4761466184
//
// Read from the AdMob console, not transcribed from memory. The six units on
// that app are App open, Banner, Interstitial, Native advanced, Rewarded and
// Rewarded interstitial; the four this app renders are below. App open and
// rewarded-interstitial are deliberately absent - no placement requests those
// formats, and an id sitting here invites someone to wire one up without
// deciding where it belongs.
//
// THE ONE RULE: an app id and its units must come from the SAME publisher.
// Mixing them produces ads that never fill, with no error and no log - just
// empty space. That is why iosAppId in app.json moved in the same commit as
// these values, and why neither should ever be edited alone.
//
// ---------------------------------------------------------------------------
// Android: still on 5117316644857484, and NOT shippable as-is.
//
// There is no Android app for this downloader under 7661654193288174 - that
// account holds five apps and only the iOS entry is this one. So Android keeps
// its old publisher, app id and units together: internally consistent, which
// is what fill depends on, rather than half-migrated into a mismatch.
//
// Before any Android release: create an AdMob app under 7661654193288174 for
// com.socials.videodownloader, generate units, and replace BOTH the values
// here and androidAppId in app.json. Play is closed to this account, so the
// realistic first Android store is Samsung Galaxy Store - and AdMob needs the
// app listed in a supported store before it will lift limited ad serving.
// ---------------------------------------------------------------------------
const AD_UNITS = {
	android: {
		banner: 'ca-app-pub-5117316644857484/3094775036',
		interstitial: 'ca-app-pub-5117316644857484/2812418014',
		native: 'ca-app-pub-5117316644857484/1499336348',
		rewarded: 'ca-app-pub-5117316644857484/3031909867',
	},
	ios: {
		banner: 'ca-app-pub-7661654193288174/8187288768',
		interstitial: 'ca-app-pub-7661654193288174/6626795082',
		native: 'ca-app-pub-7661654193288174/4026436498',
		rewarded: 'ca-app-pub-7661654193288174/3327687636',
	},
};

const units = Platform.OS === 'ios' ? AD_UNITS.ios : AD_UNITS.android;

export const BANNER_AD_UNIT_ID = __DEV__ ? TestIds.BANNER : units.banner;
export const INTERSTITIAL_AD_UNIT_ID = __DEV__
	? TestIds.INTERSTITIAL
	: units.interstitial;
export const NATIVE_AD_UNIT_ID = __DEV__ ? TestIds.NATIVE : units.native;
export const REWARDED_AD_UNIT_ID = __DEV__ ? TestIds.REWARDED : units.rewarded;

/*
	Hide every ad slot.

	App Store screenshots have to show the app, not whoever happens to win the
	auction while the shutter is open. In a debug build that is a Google test
	creative - which in this app's case has advertised YouTube - and in a
	release build it is an unpredictable third party whose branding we have no
	licence to put in our own listing.

	Debug-only by construction: `__DEV__ &&` means a release build cannot turn
	this on however the constant is set, so it can never suppress revenue in
	the shipped app. Flip it to `true`, shoot the set, flip it back.
*/
export const SCREENSHOT_MODE = __DEV__ && false;

// ---- purchases -----------------------------------------------------------
/*
	RevenueCat public SDK key.

	Safe in the binary: this is the *public* key, the one designed to ship in
	client apps. It can fetch offerings and make purchases on behalf of the
	device and nothing else. The `sk_...` secret key is a different object
	entirely and must never enter this repo.

	An empty key is a working state, not a broken one - see src/purchases.js:
	no key means no paywall and the app is free and ad-supported. That is what
	the Android build ships as until it has a store to sell through.
*/
const RC_KEYS = {
	ios: 'appl_AomRbhpbqiJixVYCTNlaYQAUCsW',
	// No Play build yet. Empty is the safe state: no key, no paywall.
	android: '',
};

export const REVENUECAT_KEY =
	Platform.OS === 'ios' ? RC_KEYS.ios : RC_KEYS.android;

/*
	Entitlement identifier, not a product identifier.

	The app asks "does this customer have `pro`?" and never "did they buy
	SKU X". That indirection is the thing that lets products be added, renamed,
	repriced or replaced from the dashboard without an app update - which is
	the entire reason this went into 1.0.
*/
export const PRO_ENTITLEMENT = 'pro';

/*
	Required alongside any paid unlock. Apple checks for both on the paywall
	and, for subscriptions, in the App Store description too - a missing EULA
	link in the description has already cost two submissions here.
*/
export const TERMS_URL = 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/';
export const PRIVACY_URL = 'https://usesabu.com/stash-privacy';

// ---- pacing --------------------------------------------------------------
// A downloader is a utility: people arrive with a task and want it done. Ads
// that interrupt that task cost more in uninstalls than they earn.
//
// Native ads sit between rows in Progress — scrollable, skippable, never over
// content. One row of separation is the minimum that still reads as a list
// rather than a feed of ads.
export const PROGRESS_AD_EVERY_ROWS = 2;

// The banner lives in the title bar now. The old anchored one sat directly
// above the tab bar — the classic accidental-click position, and AdMob counts
// accidental clicks as invalid traffic. Two banners on one screen also tends to
// depress eCPM rather than double it. Flip to true to run both.
export const SHOW_BOTTOM_BANNER = false;
// Never show one while something is actively transferring; that screen is the
// thing the user is waiting on.
export const SUPPRESS_ADS_WHILE_DOWNLOADING = true;

// Also the Photos album saved media lands in, so it stays short.
//
// NOT "Video Downloader". Every app that survives review in this category
// avoids that word in its identity - Float is "Float: Video Saver", Readdle's
// is "Documents - File Manager", and the rest of the shelf reads Offline,
// Saver, Browser, Manager. Leading with "downloader" tells a reviewer exactly
// which guideline to open (5.2.3) before they have seen a single screen.
//
// The App Store listing name is "Stash: Offline Media"; this shorter form is
// what shows under the home-screen icon. Same relationship PDFScan already has
// between "PDFScan" and "PDFScan: Doc & File Scanner", which cleared 2.3.8.
export const APP_NAME = 'Stash';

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
Questions about this policy: omnistackdev@gmail.com`;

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
	// Reserved for the ad-free upsell. Deliberately outside the pink/cyan
	// palette every other control uses: the crown has to read as a different
	// kind of thing than a tab, not as a selected one.
	gold: '#ffc94d',
	success: '#22c55e',
	danger: '#ff5a76',
	textMain: '#ffffff',
	textDim: '#a39ca6',
	border: 'rgba(255, 255, 255, 0.06)',
};
