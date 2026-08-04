// ==========================================
// Load an ESM/JSX source file into the Node test runner.
//
// The app's sources are ESM and the project is CommonJS (changing
// package.json `type` would break Metro), so we transform on the fly with the
// Babel that Expo already depends on. Module resolution is stubbed for
// anything native — those modules would throw on import outside a device.
// ==========================================
const path = require('path');
const fs = require('fs');
const Module = require('module');
const babel = require('@babel/core');
const { defaultStubs } = require('./nativeStubs');

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(ROOT, 'src');

// Metro injects __DEV__; Node doesn't. Default to a release build, since that
// is the configuration that actually ships (prod host, real ad unit ids).
if (typeof global.__DEV__ === 'undefined') global.__DEV__ = false;

/**
 * Native modules resolved to stand-ins. Seeded with the always-needed stubs
 * (react-native, expo-*, …); a test can add or override via installMocks().
 */
let mocks = { ...defaultStubs };

const originalLoad = Module._load;
let patched = false;

function patchResolver() {
	if (patched) return;
	patched = true;
	Module._load = function load(request, parent, isMain) {
		if (Object.prototype.hasOwnProperty.call(mocks, request)) {
			return mocks[request];
		}

		// A src/ module importing another src/ module (capture.js -> constants.js).
		// Node would try to read the raw ESM source and choke on `export`, so
		// route it back through the same Babel pipeline.
		if (
			request.startsWith('.') &&
			parent &&
			parent.filename &&
			parent.filename.startsWith(SRC)
		) {
			let resolved = path.resolve(path.dirname(parent.filename), request);
			if (!/\.[a-z]+$/i.test(resolved)) resolved += '.js';
			if (fs.existsSync(resolved)) return loadSrc(resolved);
		}

		return originalLoad.call(this, request, parent, isMain);
	};
}

/**
 * Register stand-ins for native modules for the remainder of the process.
 *
 * @param {Record<string, unknown>} next e.g. { 'react-native-blob-util': fake }
 */
function installMocks(next) {
	patchResolver();
	mocks = { ...mocks, ...next };
}

/** Drop test-installed overrides, keeping the always-on native stubs. */
function resetMocks() {
	mocks = { ...defaultStubs };
	cache.clear();
}

const cache = new Map();

/**
 * Compile and evaluate one of the app's source modules.
 *
 * @param {string} rel  path relative to src/, e.g. 'capture.js'
 * @param {object} [opts]
 * @param {boolean} [opts.fresh] bypass the cache (needed when a test installs
 *                               different mocks for the same module)
 */
function loadSrc(rel, { fresh = false } = {}) {
	const file = path.isAbsolute(rel) ? rel : path.join(SRC, rel);
	if (!fresh && cache.has(file)) return cache.get(file);

	patchResolver();

	const code = babel.transformSync(fs.readFileSync(file, 'utf8'), {
		filename: file,
		babelrc: false,
		configFile: false,
		plugins: [
			require.resolve('@babel/plugin-transform-modules-commonjs'),
			// downloads.js exports a context provider, so some src modules contain
			// JSX. Nothing here renders it — the transform just has to make the
			// file loadable so its non-component exports can be tested.
			[
				require.resolve('@babel/plugin-transform-react-jsx'),
				{ runtime: 'automatic' },
			],
		],
	}).code;

	const mod = new Module(file);
	mod.filename = file;
	mod.paths = Module._nodeModulePaths(path.dirname(file));
	mod._compile(code, file);

	if (!fresh) cache.set(file, mod.exports);
	return mod.exports;
}

module.exports = { ROOT, SRC, loadSrc, installMocks, resetMocks };
