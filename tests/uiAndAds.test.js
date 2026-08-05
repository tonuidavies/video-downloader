// ==========================================
// Consent, rewarded pacing, and the action sheet.
//
// Two of these replace things that were quietly broken:
//
//   * Every ad request hardcoded `requestNonPersonalizedAdsOnly: true` with no
//     consent form anywhere, so ads were untargeted worldwide — including for
//     users whose region requires no consent at all.
//   * The library's long-press menu had four Alert buttons. Android renders at
//     most three, so Cancel was silently dropped and there was no way out.
// ==========================================
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { ROOT, loadSrc, installMocks, resetMocks } = require('./helpers/loadEsm');

const read = (f) => fs.readFileSync(path.join(ROOT, 'src', f), 'utf8');
const code = (t) =>
	t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('ad consent', () => {
	beforeEach(() => resetMocks());

	test('no ad request hardcodes non-personalised any more', () => {
		// This one flag was costing the personalised-ad premium on every
		// impression, everywhere in the world.
		for (const f of ['ui.js', 'ads.js', 'NativeAdCard.js', 'rewarded.js']) {
			assert.equal(
				/requestNonPersonalizedAdsOnly:\s*true/.test(code(read(f))),
				false,
				`${f} still hardcodes NPA`,
			);
			assert.match(read(f), /adRequestOptions/, `${f} must use the consent state`);
		}
	});

	test('defaults to non-personalised before consent resolves', () => {
		// Under-monetising is recoverable; targeting someone who declined is not.
		const c = loadSrc('consent.js', { fresh: true });
		c.__reset({ personalized: false });
		assert.equal(c.adRequestOptions().requestNonPersonalizedAdsOnly, true);
	});

	test('serves personalised ads once allowed', () => {
		const c = loadSrc('consent.js', { fresh: true });
		c.__reset({ personalized: true });
		assert.equal(c.adRequestOptions().requestNonPersonalizedAdsOnly, false);
		assert.equal(c.isPersonalized(), true);
	});

	test('treats NOT_REQUIRED as permission to personalise', () => {
		// Most of the world has no consent requirement. Treating that the same as
		// a refusal is what left the money on the table.
		const src = code(read('consent.js'));
		assert.match(src, /AdsConsentStatus\.NOT_REQUIRED/);
		assert.match(src, /AdsConsentStatus\.OBTAINED/);
	});

	test('resolves consent before starting the ads SDK', () => {
		// Initialising first would send the opening requests on the wrong basis.
		const src = code(read('consent.js'));
		assert.ok(
			src.indexOf('requestInfoUpdate') < src.indexOf('mobileAds().initialize'),
			'consent must be gathered before initialize()',
		);
		// And nothing else may initialise it behind our back.
		assert.equal(/mobileAds\(\)\.initialize/.test(code(read('ads.js'))), false);
	});

	test('offers a way to change the decision later', () => {
		const c = loadSrc('consent.js', { fresh: true });
		assert.equal(typeof c.showConsentForm, 'function');
		assert.equal(typeof c.privacyOptionsRequired, 'function');
	});
});

describe('ad requests wait for the SDK', () => {
	test('consent.js exposes a readiness gate', () => {
		// Consent must resolve before initialize(), which makes startup async.
		// Ad components mount immediately, so without a gate they request before
		// the SDK is up, fail silently, and render nothing.
		const c = loadSrc('consent.js', { fresh: true });
		assert.equal(typeof c.adsReady, 'function');
		assert.ok(c.adsReady() instanceof Promise);
	});

	test('the gate resolves even when initialize throws', () => {
		// A failed init must not leave every ad component waiting on a promise
		// that never settles — that turns one error into a permanently blank UI.
		const src = code(read('consent.js'));
		assert.match(src, /finally \{\s*resolveReady\(\);/);
	});

	test('native and rewarded ads both wait for it', () => {
		// This is the regression that made the Progress ad disappear.
		for (const f of ['NativeAdCard.js', 'rewarded.js']) {
			assert.match(read(f), /adsReady\(\)/, `${f} must await SDK readiness`);
		}
	});
});

describe('privacy options entry point', () => {
	const settings = read('SettingsSheet.js');

	test('Settings can reopen the consent form', () => {
		// GDPR requires that someone who agreed can withdraw later. Without a UI
		// entry point, showConsentForm() existed but was unreachable.
		assert.match(settings, /showConsentForm/);
		assert.match(settings, /Ad privacy choices/);
	});

	test('the row is hidden where no consent applies', () => {
		// In a region with no requirement there is no decision to revisit, and
		// the row would open a form that does not exist.
		assert.match(settings, /privacyOptionsRequired/);
		assert.match(settings, /\{privacyRequired && \(/);
	});

	test('the ad basis is re-read after the form closes', () => {
		// The user may have changed nothing, or withdrawn entirely — assuming
		// either would make the screen lie.
		const fn = settings.slice(
			settings.indexOf('const openPrivacyOptions'),
			settings.indexOf('// Keep drafts in sync'),
		);
		assert.match(fn, /await showConsentForm\(\)/);
		assert.match(fn, /setPersonalised\(isPersonalized\(\)\)/);
	});

	test('states plainly which kind of ads are served', () => {
		assert.match(settings, /Ads are personalised/);
		assert.match(settings, /Ads are not personalised/);
	});
});

describe('App Tracking Transparency', () => {
	test('iOS asks for ATT, not just UMP consent', () => {
		// Without ATT the system withholds the advertising identifier and iOS
		// ads stay untargeted no matter what the consent form returned.
		const src = code(read('consent.js'));
		assert.match(src, /requestTrackingPermissionsAsync/);
	});

	test('ATT is requested after UMP resolves, before the SDK starts', () => {
		// Two permission prompts racing each other is a poor first impression,
		// and the identifier must be settled before the first ad request.
		const src = code(read('consent.js'));
		const umpAt = src.indexOf('getConsentInfo');
		const attAt = src.indexOf('await requestTracking()');
		const initAt = src.indexOf('mobileAds().initialize');
		assert.ok(umpAt < attAt, 'UMP must resolve first');
		assert.ok(attAt < initAt, 'ATT must precede initialize()');
	});

	test('a declined ATT prompt forces non-personalised', () => {
		const src = code(read('consent.js'));
		assert.match(src, /if \(!tracking\) personalized = false;/);
	});

	test('degrades safely when the module is absent', async () => {
		const c = loadSrc('consent.js', { fresh: true });
		c.__setTracking(null);
		assert.equal(c.hasTrackingModule(), false);
		// Android is unaffected either way, so this must not throw.
		assert.equal(typeof (await c.requestTracking()), 'boolean');
	});

	test('the usage string is declared for the App Store', () => {
		// iOS rejects the request outright without NSUserTrackingUsageDescription.
		const appJson = JSON.parse(
			fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'),
		);
		const plugin = appJson.expo.plugins.find(
			(p) => Array.isArray(p) && p[0] === 'expo-tracking-transparency',
		);
		assert.ok(plugin, 'the tracking plugin must be configured');
		assert.ok(
			plugin[1].userTrackingPermission.length > 20,
			'Apple rejects a vague or empty purpose string',
		);
	});
});

describe('native ad variants', () => {
	const card = read('NativeAdCard.js');

	test('both variants carry the Ad badge', () => {
		// Policy applies to every format, not just the compact one.
		const badges = card.match(/>Ad</g) || [];
		assert.ok(badges.length >= 2, 'each variant needs its own attribution');
	});

	test('the large variant shows media and a real CTA button', () => {
		assert.match(card, /NativeAssetType\.IMAGE/);
		assert.match(card, /largeCta/);
	});

	test('the large image keeps Google\'s served aspect ratio', () => {
		// 1.91:1 is what AdMob serves; anything else letterboxes or crops the
		// subject out.
		assert.match(card, /aspectRatio: 1\.91/);
	});

	test('variant selection defaults to compact', () => {
		assert.match(card, /variant = 'compact'/);
	});

	test('Progress uses the large variant', () => {
		// That screen is empty most of the time; a compact row wastes it.
		const progress = read('ProgressScreen.js');
		const uses = progress.match(/variant='large'/g) || [];
		assert.ok(uses.length >= 2, 'empty state and in-list slots');
	});
});

describe('rewarded pacing', () => {
	const r = loadSrc('rewarded.js', { fresh: true });
	const HOUR = 60 * 60 * 1000;
	const now = 1_000_000_000_000;

	test('never offers to a brand-new user', () => {
		// Someone on their first download is still deciding whether they like
		// the app.
		assert.equal(
			r.shouldOfferReward({ completedDownloads: 1, now }),
			false,
		);
	});

	test('offers once past the threshold', () => {
		assert.equal(
			r.shouldOfferReward({ completedDownloads: 5, lastOfferedAt: 0, now }),
			true,
		);
	});

	test('respects the cooldown', () => {
		assert.equal(
			r.shouldOfferReward({
				completedDownloads: 20,
				lastOfferedAt: now - HOUR,
				now,
			}),
			false,
			'an hour after the last offer is far too soon',
		);
		assert.equal(
			r.shouldOfferReward({
				completedDownloads: 20,
				lastOfferedAt: now - 7 * HOUR,
				now,
			}),
			true,
		);
	});

	test('does not offer while the reward is already active', () => {
		assert.equal(
			r.shouldOfferReward({
				completedDownloads: 20,
				lastOfferedAt: 0,
				rewardUntil: now + HOUR,
				now,
			}),
			false,
		);
	});

	test('the cooldown is measured in hours, not minutes', () => {
		assert.ok(r.REWARD_COOLDOWN_MS >= 4 * HOUR, 'must stay genuinely rare');
		assert.ok(r.REWARD_MIN_DOWNLOADS >= 3);
	});

	test('rewardIsActive tracks expiry', () => {
		assert.equal(r.rewardIsActive(now + 1000, now), true);
		assert.equal(r.rewardIsActive(now - 1000, now), false);
		assert.equal(r.rewardIsActive(0, now), false);
	});
});

describe('action sheet', () => {
	const sheet = read('ActionSheet.js');
	const library = read('LibraryScreen.js');

	test('the library no longer uses Alert for its menu', () => {
		// Android caps AlertDialog at three buttons; the fourth — Cancel — was
		// dropped, leaving no visible way out.
		assert.equal(/Alert\.alert/.test(code(library)), false);
		assert.match(library, /ActionSheet/);
	});

	test('always renders an explicit Cancel', () => {
		assert.match(sheet, />Cancel</);
	});

	test('the backdrop dismisses too', () => {
		assert.match(sheet, /Pressable[\s\S]*?onPress=\{onClose\}/);
	});

	test('respects the home indicator', () => {
		// A sheet flush to the bottom edge puts Cancel under the iPhone home bar.
		assert.match(sheet, /useSafeAreaInsets/);
		assert.match(sheet, /insets\.bottom/);
	});

	test('closes before running the action', () => {
		// Opening a modal from inside a modal leaves two fighting for the screen.
		assert.match(sheet, /onClose\(\);\s*[\s\S]{0,220}setTimeout/);
	});
});

describe('the in-page download bridge can actually be reached', () => {
	const home = read('HomeScreen.js');
	const constants = loadSrc('constants.js');

	test('the bridge is enabled', () => {
		// It fetches with the page's own session and origin, with HttpOnly
		// cookies applied by the browser rather than reconstructed by us — a
		// genuinely different request from anything the native side can make.
		// It runs last, so when CORS does block it, it costs nothing.
		assert.equal(constants.ENABLE_WEBVIEW_BRIDGE, true);
	});

	test('the WebView survives the switch to the Progress tab', () => {
		// Starting a download navigates to Progress, which unmounts the WebView
		// immediately — long before the native engines fail and the bridge is
		// reached. `bridgeBusy` only becomes true once the bridge is already
		// running, which is too late to keep alive the thing it depends on.
		assert.match(home, /\{active \|\| bridgeBusy \|\| activeCount > 0 \?/);
	});
});

describe('the browser comes back where you left it', () => {
	const home = read('HomeScreen.js');

	test('the WebView reloads the current page, not the first one', () => {
		// The WebView is unmounted whenever Browse is hidden, to keep a playing
		// video page from holding memory. On remount it reloaded `browserUrl`,
		// which is only ever set when you OPEN a link — so every trip to another
		// tab dropped you back at the page you started from.
		assert.match(home, /source=\{\{ uri: mountUrl \|\| browserUrl \}\}/);
		assert.equal(
			/source=\{\{ uri: browserUrl \}\}/.test(code(home)),
			false,
			'browserUrl alone is the page you opened, not the page you are on',
		);
	});

	test('the live url is tracked as you browse', () => {
		// Scoped to onNav on purpose. `resetForNewPage` also assigns this ref, so
		// an unscoped match stays green even when the tracking that matters —
		// following navigation WITHIN a page — has been deleted.
		const onNav = home.slice(
			home.indexOf('const onNav = useCallback'),
			home.indexOf('[resetForNewPage, armFallbackTimer]'),
		);
		assert.ok(onNav.length > 0, 'onNav must exist');
		assert.match(onNav, /currentUrlRef\.current = url;/);
	});

	test('the mount url changes only on open or tab return', () => {
		// If it followed the live url on every render, react-native-webview would
		// reload the page it is already showing — mid-scroll, mid-playback.
		const eff = home.slice(
			home.indexOf('const [mountUrl, setMountUrl]'),
			home.indexOf('}, [active, browserUrl]);'),
		);
		assert.ok(eff.length > 0, 'the mount-url effect must exist');
		assert.match(eff, /if \(active\) setMountUrl\(currentUrlRef\.current \|\| browserUrl\)/);
	});
});

describe('the preview sheet stays out of the way', () => {
	const home = read('HomeScreen.js');

	test('does not exist unless it is open', () => {
		// Two attempts at hiding it by sliding it off-screen both reached the
		// user with the sheet still visible: a hardcoded 600px, then a measured
		// height. Both depend on a number being correct at the moment it is
		// read, and on a device that number can be stale or measured before the
		// content settles. Not rendering has no such failure mode.
		assert.match(home, /\{showSheet && !!media && \(\s*<Animated\.View/);
	});

	test('hiding is not an animation any more', () => {
		// If closing still animated to an off-screen offset, the sheet would be
		// mounted while closed and we would be back to trusting the number.
		assert.equal(
			/toValue: showSheet \? 0 :/.test(code(home)),
			false,
			'a conditional toValue means it is still mounted when closed',
		);
		// The remaining animation only ever brings it IN.
		assert.match(home, /if \(!showSheet\) return;/);
		assert.match(home, /toValue: 0,/);
	});
});

describe('iPhone safe areas', () => {
	test('the player positions from insets, not a magic number', () => {
		const player = read('PlayerModal.js');
		assert.equal(
			/top:\s*40/.test(code(player)),
			false,
			'a fixed offset sits under the Dynamic Island',
		);
		assert.match(player, /insets\.top/);
		assert.match(player, /insets\.bottom/);
	});

	test('the player cannot spin forever', () => {
		// Some expo-video builds never emit readyToPlay for a local file.
		assert.match(read('PlayerModal.js'), /setTimeout\(\(\) => setLoading\(false\)/);
	});
});
