// ==========================================
// Saving a finished download to the system gallery.
//
// One line here caused two user-visible bugs at once. `addAssetsToAlbumAsync`
// takes a third argument, `copyAsset`, and we passed `false` — which means
// *move*. On Android 11+ moving an asset in MediaStore requires a write
// request, so every single download raised "Allow Video Downloader to modify
// this video?". The move also relocated the file, invalidating the uri we had
// already captured, which is why the player opened on a black screen.
//
// createAssetAsync alone has neither problem.
// ==========================================
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { ROOT } = require('./helpers/loadEsm');

const read = (f) => fs.readFileSync(path.join(ROOT, 'src', f), 'utf8');

/**
 * Strip comments before matching.
 *
 * The comment explaining this bug names the very API the test forbids, so a
 * naive grep passes or fails on prose rather than code. Twice now a test of
 * mine has asserted against its own documentation.
 */
const code = (text) =>
	text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const source = code(read('downloads.js'));

describe('gallery save', () => {
	test('never moves an asset into an album', () => {
		// This is the call that triggered the permission prompt. If it comes
		// back, it must at least not be a move — but the simplest correct answer
		// is not to call it at all.
		assert.equal(
			/addAssetsToAlbumAsync/.test(source),
			false,
			'moving assets between albums prompts the user on every download',
		);
		assert.equal(
			/createAlbumAsync/.test(source),
			false,
			'creating an album with an existing asset moves it, same prompt',
		);
	});

	test('still publishes to the gallery', () => {
		// Dropping the album must not mean dropping gallery visibility.
		assert.match(source, /createAssetAsync/);
	});

	test('falls back to the local file when the gallery write fails', () => {
		// Permission can be revoked mid-flight. The download is on disk and
		// playable either way, so this must not fail the job.
		const fn = source.slice(
			source.indexOf('const saveToGallery'),
			source.indexOf('// ---- run one job'),
		);
		assert.match(fn, /catch/);
		assert.match(fn, /return localUri/);
	});

	test('records a playable local path alongside the asset uri', () => {
		// The player needs something it can open. A bare path is not a uri, and
		// the MediaStore asset can be relocated by the OS — so we keep our own
		// copy's file:// uri as the primary source.
		assert.match(source, /localPath: toUri\(result\.path\)/);
	});
});

describe('player sources', () => {
	const player = code(read('PlayerModal.js'));

	test('prefers the app-owned file over the gallery asset', () => {
		// Match the arrow that builds the list, not the useMemo dependency array
		// below it — they are textually identical, and asserting on the deps
		// passed happily while the actual source list had been reduced to one.
		assert.match(player, /=>\s*\[item\.localPath,\s*item\.uri\]/);
	});

	test('surfaces a load failure instead of showing black', () => {
		assert.match(player, /statusChange/);
		assert.match(player, /won’t play/);
	});
});
