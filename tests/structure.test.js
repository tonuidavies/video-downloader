// ==========================================
// Structural guards.
//
// Cheap static checks for the class of mistake that a refactor introduces and
// nobody notices until the app is on a device: an import that no longer
// resolves, a secret drifting into the wrong request, a source file that
// doesn't parse.
//
// Metro would eventually catch the syntax errors, but only after a rebuild —
// these run in a second.
// ==========================================
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const parser = require('@babel/parser');

const { ROOT, SRC } = require('./helpers/loadEsm');

const PARSE_OPTS = {
	sourceType: 'module',
	plugins: [
		'jsx',
		'classProperties',
		'objectRestSpread',
		'optionalChaining',
		'nullishCoalescingOperator',
		'dynamicImport',
	],
};

const sourceFiles = [
	'App.js',
	'index.js',
	...fs
		.readdirSync(SRC)
		.filter((f) => f.endsWith('.js'))
		.map((f) => path.join('src', f)),
];

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const parse = (rel) => parser.parse(read(rel), PARSE_OPTS);

describe('every source file parses', () => {
	for (const rel of sourceFiles) {
		test(rel, () => {
			assert.doesNotThrow(() => parse(rel));
		});
	}
});

describe('local imports resolve to real exports', () => {
	// Collect what each module exports.
	const exportsOf = new Map();
	for (const rel of sourceFiles) {
		const names = new Set();
		for (const node of parse(rel).program.body) {
			if (node.type === 'ExportNamedDeclaration') {
				if (node.declaration) {
					if (node.declaration.declarations) {
						node.declaration.declarations.forEach((d) => names.add(d.id.name));
					} else if (node.declaration.id) {
						names.add(node.declaration.id.name);
					}
				}
				node.specifiers.forEach((s) => names.add(s.exported.name));
			}
			if (node.type === 'ExportDefaultDeclaration') names.add('default');
		}
		exportsOf.set(rel.replace(/^src\//, '').replace(/\.js$/, ''), names);
	}

	for (const rel of sourceFiles) {
		test(rel, () => {
			for (const node of parse(rel).program.body) {
				if (node.type !== 'ImportDeclaration') continue;
				const spec = node.source.value;
				if (!spec.startsWith('./')) continue;

				const key = spec.replace(/^\.\/(src\/)?/, '');
				const available = exportsOf.get(key);
				assert.ok(available, `${rel} imports missing module '${spec}'`);

				for (const s of node.specifiers) {
					const wanted =
						s.type === 'ImportDefaultSpecifier'
							? 'default'
							: s.imported && s.imported.name;
					if (!wanted) continue;
					assert.ok(
						available.has(wanted),
						`${rel}: '${wanted}' is not exported by ${spec}`,
					);
				}
			}
		});
	}
});

describe('secrets stay on our side of the wire', () => {
	test('API_KEY is referenced only by the backend client', () => {
		// It authenticates us to OUR extractor. Any other module reaching for it
		// is a step toward leaking it to a CDN.
		const users = sourceFiles.filter((rel) => {
			if (rel === 'src/constants.js') return false;
			return /\bAPI_KEY\b/.test(read(rel));
		});
		assert.deepEqual(
			users,
			['src/api.js'],
			`unexpected API_KEY consumers: ${users.join(', ')}`,
		);
	});

	test('capture.js never references the API key', () => {
		// capture.js builds the headers that go to Instagram/TikTok.
		assert.equal(/API_KEY/.test(read('src/capture.js')), false);
	});

	test('the download engine never references the API key', () => {
		assert.equal(/API_KEY/.test(read('src/downloader.js')), false);
		assert.equal(/API_KEY/.test(read('src/downloads.js')), false);
	});
});

describe('no references to removed APIs', () => {
	// These were real breakages: storage.js imported a DEFAULT_PORT that had
	// never existed, so the saved port was always undefined.
	// NOTE: createDownloadResumable was briefly on this list, when the parallel
	// engine replaced it. It is back as the default download path — the parallel
	// engine ran the Java heap close to Android's 256 MB ceiling alongside a
	// live WebView and crashed on device. Slower and working beats faster and
	// crashing, so it is deliberately allowed again.
	const banned = [
		['DEFAULT_PORT', 'the port setting was folded into the host URL'],
		['loadServer', 'renamed to loadSettings'],
		['saveServer', 'renamed to saveSettings'],
	];

	for (const [symbol, why] of banned) {
		test(`${symbol} is gone (${why})`, () => {
			const hits = sourceFiles.filter((rel) =>
				new RegExp(`\\b${symbol}\\b`).test(read(rel)),
			);
			assert.deepEqual(hits, [], `still referenced in: ${hits.join(', ')}`);
		});
	}
});

describe('react-native-blob-util is configured safely', () => {
	test('every request is written to a file, never buffered in memory', () => {
		// RNBU picks its response mode from the config:
		//   (options.fileCache || options.path != null) ? FileStorage : KeepInMemory
		// KeepInMemory does `byte[] b = resp.body().bytes()` and then base64s it,
		// so a single path-less request against a large video is ~2.3x the file
		// resident in the heap — an instant OutOfMemoryError. A HEAD is not safe
		// either: redirects and misconfigured edges do return bodies for HEAD.
		const engine = read('src/downloader.js');
		const configs = [...engine.matchAll(/ReactNativeBlobUtil\.config\(\{([\s\S]*?)\}\)/g)];

		assert.ok(configs.length > 0, 'expected at least one RNBU config block');
		for (const [, body] of configs) {
			assert.ok(
				/\bpath\b/.test(body) || /\bfileCache\b/.test(body),
				`RNBU config without a path (would buffer in memory):\n{${body}}`,
			);
		}
	});

	test('no request sets trusty', () => {
		// `trusty: true` disables certificate validation — and on Android it
		// doesn't even work: RNBU throws
		//   IllegalStateException: Use of own trust manager but none defined
		// because sharedTrustManager is never set, so EVERY download fails.
		const users = sourceFiles.filter((rel) => /\btrusty\b/.test(read(rel)));
		assert.deepEqual(users, [], `trusty found in: ${users.join(', ')}`);
	});
});

describe('backend usage stays a fallback', () => {
	test('the landing screen never calls the extractor', () => {
		// Firing /extract on paste raced the WebView: the backend answered
		// first, armed the sheet as `_source: backend`, and client capture then
		// refused to override it — so every paste-and-go used the server.
		const home = read('src/HomeScreen.js');
		const landingEffect = /if \(browserUrl\) return;[\s\S]{0,400}?triggerExtraction\(/.test(
			home,
		);
		assert.equal(
			landingEffect,
			false,
			'HomeScreen must not call triggerExtraction from the landing screen',
		);
	});

	test('only api.js talks to the extractor endpoint', () => {
		const callers = sourceFiles.filter(
			(rel) => rel !== 'src/api.js' && /fetch\(\s*apiUrl/.test(read(rel)),
		);
		assert.deepEqual(callers, []);
	});

	test('the download button never asks the server', () => {
		// This is a client-side downloader. Tapping Download with nothing armed
		// used to call the backend, so the app told people "Cannot reach the
		// server. Check the address in Settings." — about a server they do not
		// run, for a page it can usually read on its own.
		const home = read('src/HomeScreen.js');
		const fab = home.slice(
			home.indexOf('{/* Download FAB */}'),
			home.indexOf('<LinearGradient', home.indexOf('{/* Download FAB */}')),
		);
		assert.ok(fab.length > 0, 'the FAB must exist');
		assert.match(fab, /rescanPage\(\)/);
		assert.equal(
			/triggerExtraction/.test(fab),
			false,
			'the FAB must not reach for the backend',
		);
	});

	test('closing the sheet frees the capture for the next video', () => {
		// Dismissing used to only hide the sheet. On a feed that leaves the
		// button pointed at the video you just declined: the next one posts
		// candidates at the SAME rank, and an equal rank does not replace.
		const home = read('src/HomeScreen.js');
		const fn = home.slice(
			home.indexOf('const dismissSheet = useCallback'),
			home.indexOf('}, [scheduleAutoRescans, injectRescan]);'),
		);
		assert.ok(fn.length > 0, 'dismissSheet must exist');
		assert.match(fn, /setMedia\(null\)/);
		assert.match(fn, /bestRef\.current = \{ key: pageUrlRef\.current, rank: 0 \}/);
		assert.match(fn, /injectRescan\(\)/);
		// And the close button must actually use it.
		assert.match(home, /onPress=\{dismissSheet\}/);
	});

	test('X is resolved through its own endpoint, not the wire', () => {
		const home = read('src/HomeScreen.js');
		assert.match(home, /resolveTweetVideo/);
		assert.match(home, /tryTwitter\(u\)/);
		// On the manual tap too — that is when the user is asking for it.
		assert.match(home, /tryTwitter\(pageUrlRef\.current\)/);
	});

	test('the readout records what was rejected, not just what survived', () => {
		// Recording only parsed candidates makes "nothing captured" cover two
		// opposite problems: the page sent nothing, and the page sent plenty
		// that we discarded. Those need opposite fixes.
		const home = read('src/HomeScreen.js');
		assert.match(home, /rejected: true/);
		const handler = home.slice(
			home.indexOf('const cand = parseCaptureMessage(raw);'),
			home.indexOf('const pageUrl = pageUrlRef.current;'),
		);
		assert.ok(handler.length > 0);
		assert.match(handler, /if \(!cand\) \{/);
		assert.match(handler, /seenRef\.current = \[/);
	});

	test('the app retries the scan itself, on a schedule', () => {
		// Facebook only gave up its video when the refresh button was pressed —
		// so the url WAS on the page, just not when the script last looked.
		// Requiring a tap to win that race is the app asking the user to do its
		// retry for it.
		const home = read('src/HomeScreen.js');
		assert.match(home, /\[1500, 4000, 8000\]\.map/);
		assert.match(home, /scheduleAutoRescans\(\)/);
		// They must stop once something is armed, and not outlive the page.
		assert.match(home, /if \(mediaRef\.current\) return;/);
		assert.match(home, /clearAutoRescans\(\)/);
	});

	test('a manual rescan looks twice before reporting failure', () => {
		// One pass reports "no video found" while the page is still hydrating,
		// which is how that message lands on a page that has one.
		const home = read('src/HomeScreen.js');
		const fn = home.slice(
			home.indexOf('const rescanPage = useCallback'),
			home.indexOf('}, [injectRescan]);'),
		);
		assert.ok(fn.length > 0, 'rescanPage must exist');
		assert.equal(
			(fn.match(/injectRescan\(\)/g) || []).length,
			2,
			'two passes: one immediate, one after a beat',
		);
	});

	test('a rescan re-reads the page itself', () => {
		const home = read('src/HomeScreen.js');
		assert.match(home, /window\.__vdRescan && window\.__vdRescan\(\)/);
		// And the script must actually expose it, clearing its dedupe map so
		// everything the page holds is offered again.
		const cap = read('src/capture.js');
		assert.match(cap, /window\.__vdRescan = function/);
		assert.match(cap, /try \{ seen = \{\}; \} catch\(e\)\{\}/);
	});

	test('the browser only escalates for supported links', () => {
		// Arming the backend fallback on every page load would ship the user's
		// entire browsing history — session tokens included — off the device.
		const home = read('src/HomeScreen.js');
		const onLoadEnd = home.slice(home.indexOf('onLoadEnd='));
		assert.ok(
			onLoadEnd.includes('looksLikeSupportedLink'),
			'onLoadEnd must gate armFallbackTimer on looksLikeSupportedLink',
		);
	});
});
