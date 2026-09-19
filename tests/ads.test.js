// ==========================================
// Ad configuration and placement.
//
// Ad bugs are silent: a wrong unit id doesn't throw, it just never fills, and
// you discover it weeks later as missing revenue. The banner ids in this repo
// were placeholders (…/1234567890) and would never have served anything.
//
// The placement rules matter for a different reason. This is a utility app —
// people arrive with a task. Ads that sit on top of that task cost more in
// uninstalls than they earn, so the rules about when NOT to show one are worth
// pinning down as firmly as the ids.
// ==========================================
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { ROOT, loadSrc } = require('./helpers/loadEsm');

const constants = loadSrc('constants.js');
const source = fs.readFileSync(path.join(ROOT, 'src', 'constants.js'), 'utf8');
const appJson = JSON.parse(
	fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'),
);

/*
	Publishers are per PLATFORM now, not per repo.

	iOS moved to 7661654193288174 - the account that actually holds the
	"Downloader" AdMob app - while Android stayed on 5117316644857484, because
	no Android app for this package exists under the new publisher yet.

	So these tests no longer pin one publisher globally. They assert the rule
	that actually governs whether an ad fills: within a platform, the app id and
	its unit ids must come from the SAME publisher. Mixing them yields no ads,
	no error and no log - just empty space - which is the failure this file
	exists to prevent.
*/
const PUBLISHERS = {
	android: 'ca-app-pub-5117316644857484',
	ios: 'ca-app-pub-7661654193288174',
};
const UNIT = new RegExp(
	`^(?:${Object.values(PUBLISHERS).join('|')})/\\d{10}$`,
);

/**
 * Placeholders that have actually shipped in this repo.
 *
 * A format check cannot catch these — `1234567890` is ten digits and passes
 * every structural rule a real id does. Nothing short of the AdMob dashboard
 * proves an id is real, so the honest guard is a denylist of the specific fakes
 * that were once live here.
 */
const KNOWN_PLACEHOLDERS = [
	'1234567890',
	'0987654321',
	'4813266605', // the old interstitial pair, replaced with per-platform ids
	'7842966656',
];

describe('ad unit ids', () => {
	// Tests run with __DEV__ = false, i.e. the release configuration.
	test('production uses real unit ids, not test ids', () => {
		for (const [name, id] of [
			['banner', constants.BANNER_AD_UNIT_ID],
			['interstitial', constants.INTERSTITIAL_AD_UNIT_ID],
			['native', constants.NATIVE_AD_UNIT_ID],
			['rewarded', constants.REWARDED_AD_UNIT_ID],
		]) {
			assert.match(id, UNIT, `${name} is not a real unit id: ${id}`);
			assert.equal(
				id.includes('3940256099942544'),
				false,
				`${name} is Google's test id — no revenue in production`,
			);
			for (const fake of KNOWN_PLACEHOLDERS) {
				assert.equal(
					id.endsWith(`/${fake}`),
					false,
					`${name} is the placeholder ${fake} — it will never fill`,
				);
			}
		}
	});

	test('every unit id is distinct', () => {
		// Reusing one id across formats silently under-reports and can breach
		// AdMob policy.
		const ids = [
			constants.BANNER_AD_UNIT_ID,
			constants.INTERSTITIAL_AD_UNIT_ID,
			constants.NATIVE_AD_UNIT_ID,
			constants.REWARDED_AD_UNIT_ID,
		];
		assert.equal(new Set(ids).size, ids.length, 'duplicate unit ids');
	});

	test('development falls back to test ids', () => {
		// Serving real ads to yourself is how AdMob accounts get flagged for
		// invalid traffic.
		assert.match(source, /__DEV__\s*\?\s*TestIds\.BANNER/);
		assert.match(source, /__DEV__\s*\n?\s*\?\s*TestIds\.INTERSTITIAL/);
		assert.match(source, /__DEV__\s*\?\s*TestIds\.NATIVE/);
		assert.match(source, /__DEV__\s*\?\s*TestIds\.REWARDED/);
	});

	test('android and ios have separate unit blocks', () => {
		// A single shared id across platforms is the mistake that was already in
		// app.json: both app ids were identical, and one of them was wrong.
		assert.match(source, /android:\s*\{/);
		assert.match(source, /ios:\s*\{/);
		const android = source.slice(source.indexOf('android: {'), source.indexOf('ios: {'));
		const ios = source.slice(source.indexOf('ios: {'));
		for (const kind of ['banner', 'interstitial', 'native', 'rewarded']) {
			const a = new RegExp(`${kind}: '([^']+)'`).exec(android)?.[1];
			const i = new RegExp(`${kind}: '([^']+)'`).exec(ios)?.[1];
			assert.ok(a && i, `${kind} missing on one platform`);
			assert.notEqual(a, i, `${kind} id is shared between platforms`);
		}
	});
});

describe('app ids', () => {
	const plugin = appJson.expo.plugins.find(
		(p) => Array.isArray(p) && p[0] === 'react-native-google-mobile-ads',
	);

	test('are configured per platform', () => {
		assert.ok(plugin, 'the ads plugin must be configured');
		const { androidAppId, iosAppId } = plugin[1];
		assert.match(androidAppId, new RegExp(`^${PUBLISHERS.android}~\\d{10}$`));
		assert.match(iosAppId, new RegExp(`^${PUBLISHERS.ios}~\\d{10}$`));
		assert.notEqual(
			androidAppId,
			iosAppId,
			'android and ios app ids must differ — they were identical',
		);
	});

	test('each platform pairs its app id with units from the same publisher', () => {
		/*
			The one rule. An app id from one AdMob account beside units from
			another produces ads that never fill, silently - no error, no log.
			It has already happened on a sibling app in this account, on Android,
			for months.
		*/
		const { androidAppId, iosAppId } = plugin[1];
		const pub = (id) => String(id).replace('ca-app-pub-', '').split(/[~/]/)[0];

		const android = source.slice(
			source.indexOf('android: {'),
			source.indexOf('ios: {'),
		);
		const ios = source.slice(source.indexOf('ios: {'));

		for (const [platform, appId, block] of [
			['android', androidAppId, android],
			['ios', iosAppId, ios],
		]) {
			const unitPubs = [
				...new Set(
					[...block.matchAll(/ca-app-pub-(\d+)/g)].map((m) => m[1]),
				),
			];
			assert.equal(
				unitPubs.length,
				1,
				`${platform} units span more than one publisher: ${unitPubs.join(', ')}`,
			);
			assert.equal(
				unitPubs[0],
				pub(appId),
				`${platform} app id is publisher ${pub(appId)} but its units are ${unitPubs[0]} — these ads will never fill`,
			);
		}
	});

	test('app ids use ~ and unit ids use /', () => {
		// Mixing the two separators is a common copy-paste error that yields no
		// ads and no error message.
		const { androidAppId, iosAppId } = plugin[1];
		assert.ok(androidAppId.includes('~') && !androidAppId.includes('/'));
		assert.ok(iosAppId.includes('~') && !iosAppId.includes('/'));
		assert.ok(constants.BANNER_AD_UNIT_ID.includes('/'));
	});
});

describe('placement rules', () => {
	const progress = fs.readFileSync(
		path.join(ROOT, 'src', 'ProgressScreen.js'),
		'utf8',
	);

	test('Progress always carries one ad, below the downloads', () => {
		// Position replaces suppression. The old rules — "more than 2 rows" plus
		// "not while downloading" — meant the slot only ever filled when the
		// screen was empty, because downloads finish in moments.
		assert.match(progress, /footerAd/);
	});

	test('the ad slot lives outside the empty/list branch', () => {
		// It was rendered inside BOTH branches, which looks equivalent and is
		// not: starting a download swaps ScrollView for FlatList, unmounting the
		// card and destroying a loaded ad, then requesting a fresh one. Every
		// transition gambled on a new fill, so the ad only survived on a screen
		// that had been left alone — i.e. after Clear finished.
		const slotAt = progress.indexOf('styles.footerAd');
		assert.ok(slotAt > 0, 'the persistent slot must exist');

		const before = progress.slice(0, slotAt);
		assert.ok(
			before.includes('<ScrollView') && before.includes('<FlatList'),
			'the slot must come after both branches, not inside one',
		);

		// And exactly one of them — a second would be the old per-branch copy.
		assert.equal(progress.match(/styles\.footerAd/g).length, 1);

		// The branches themselves must render no large card of their own.
		const branches = progress.slice(
			progress.indexOf('jobs.length === 0 ?'),
			slotAt,
		);
		assert.equal(
			/ListFooterComponent/.test(branches),
			false,
			'a list footer ad remounts with the list',
		);
	});

	test('inline ads still hold back during an active transfer', () => {
		// Those land BETWEEN rows, next to a progress bar the user is watching.
		// The footer ad does not, which is why only these are gated.
		assert.equal(constants.SUPPRESS_ADS_WHILE_DOWNLOADING, true);
		assert.match(
			progress,
			/showInlineAds\s*=\s*\n?\s*!\(SUPPRESS_ADS_WHILE_DOWNLOADING && transferring\)/,
		);
	});

	test('inline ads need enough rows to sit between', () => {
		assert.match(progress, /jobs\.length > PROGRESS_AD_EVERY_ROWS/);
	});

	test('a failed ad request is retried with backoff', () => {
		// A slot meant to be permanently on screen cannot give up after one
		// attempt: a momentary no-fill, or a request that raced the SDK, would
		// otherwise leave a blank space for the rest of the session.
		const card = fs.readFileSync(
			path.join(ROOT, 'src', 'NativeAdCard.js'),
			'utf8',
		);
		assert.match(card, /setTimeout\(\(\) => request\(attempt \+ 1\), delay\)/);
		// Bounded, so a misconfigured unit doesn't spin forever.
		assert.match(card, /if \(delay === undefined\) return;/);
	});

	test('no ad is appended after the last row', () => {
		// A trailing ad reads as content the user has to scroll past to confirm
		// they have reached the end.
		assert.match(progress, /!isLast/);
	});

	test('the interval leaves real rows between ads', () => {
		assert.ok(constants.PROGRESS_AD_EVERY_ROWS >= 2);
	});
});

describe('Finished tab ad placement', () => {
	const library = fs.readFileSync(
		path.join(ROOT, 'src', 'LibraryScreen.js'),
		'utf8',
	);

	test('a short library still carries an ad', () => {
		const footer = library.slice(
			library.indexOf('ListFooterComponent'),
			library.indexOf('ListEmptyComponent'),
		);
		assert.ok(footer.length > 0, 'the footer must exist');
		assert.match(footer, /<NativeAdCard/);
	});

	test('the arithmetic is checked against a real short library', () => {
		// Done as arithmetic rather than a regex, so it fails if the interval or
		// the column count changes in a way that reopens the gap: the ads sit
		// BETWEEN rows and are skipped after the last one, so at three columns
		// six videos make two rows whose only eligible slot is also the final
		// row — no ad at all until the seventh video.
		const { LIBRARY_COLUMNS, LIB_AD_EVERY_ROWS } = constants;
		const inlineAdsFor = (videos) => {
			const rows = Math.ceil(videos / LIBRARY_COLUMNS);
			let n = 0;
			for (let i = 0; i < rows; i += 1) {
				if ((i + 1) % LIB_AD_EVERY_ROWS === 0 && i !== rows - 1) n += 1;
			}
			return n;
		};
		assert.equal(inlineAdsFor(6), 0, 'six videos yield no inline ad');
		assert.equal(inlineAdsFor(3), 0);
		assert.match(library, /ListFooterComponent/);
	});
});

describe('native ad card', () => {
	const card = fs.readFileSync(
		path.join(ROOT, 'src', 'NativeAdCard.js'),
		'utf8',
	);

	test('carries the required Ad attribution', () => {
		// AdMob policy: a native ad must be identifiable as an ad.
		assert.match(card, /adBadge/);
		assert.match(card, />Ad</);
	});

	test('renders nothing until an ad loads', () => {
		// An empty reserved slot is worse than no slot.
		assert.match(card, /if \(!ad\) return null;/);
	});

	test('destroys the ad on unmount', () => {
		// Native ads hold native memory; leaking one per list row would be a
		// steady drain on a screen users revisit.
		assert.match(card, /\.destroy\(\)/);
	});

	test('requests once per slot, not per render', () => {
		// A request per render burns impressions and looks like invalid traffic.
		assert.match(card, /useEffect\(/);
		assert.match(card, /createForAdRequest/);
		const effect = card.slice(card.indexOf('useEffect('), card.indexOf('return ad;'));
		assert.match(effect, /\}, \[enabled\]\);/, 'effect must not depend on render state');
	});
});
