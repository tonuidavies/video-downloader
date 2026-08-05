// ==========================================
// Library: thumbnails, availability and grid.
//
// Two long-standing complaints live here, and both are quiet failures:
//
//   * "come back after a few days and videos no longer play" — the entry is
//     still listed, the tile still looks fine, and tapping it opens black.
//   * TikTok tiles never had a thumbnail at all.
//
// Both come from trusting things the app doesn't own: a MediaStore asset the
// OS can reclaim, and a signed remote thumbnail url that expires.
// ==========================================
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { loadSrc, installMocks, resetMocks } = require('./helpers/loadEsm');
const { createMockBlobUtil } = require('./helpers/mockBlobUtil');

const load = (mod) => {
	resetMocks();
	installMocks({ 'react-native-blob-util': createMockBlobUtil().blobUtil });
	return loadSrc(mod, { fresh: true });
};

describe('bestThumbnail', () => {
	const t = load('thumbnails.js');

	test('prefers the still extracted from the file', () => {
		// The local still cannot expire; the scraped url can and does.
		assert.equal(
			t.bestThumbnail({ localThumb: 'file:///t.jpg', thumbnail: 'https://cdn/x.jpg' }),
			'file:///t.jpg',
		);
	});

	test('falls back to the remote url', () => {
		assert.equal(
			t.bestThumbnail({ thumbnail: 'https://cdn/x.jpg' }),
			'https://cdn/x.jpg',
		);
	});

	test('returns null when there is nothing, so the caller can draw a placeholder', () => {
		assert.equal(t.bestThumbnail({}), null);
		assert.equal(t.bestThumbnail(null), null);
	});
});

describe('localThumbnail', () => {
	beforeEach(() => resetMocks());

	test('extracts a frame from the downloaded file', async () => {
		const t = load('thumbnails.js');
		const asked = [];
		t.__setThumbnailModule({
			getThumbnailAsync: async (uri, opts) => {
				asked.push({ uri, opts });
				return { uri: 'file:///cache/thumb.jpg' };
			},
		});

		const out = await t.localThumbnail('file:///docs/v.mp4', 'https://cdn/x.jpg');
		assert.equal(out, 'file:///cache/thumb.jpg');
		assert.equal(asked[0].uri, 'file:///docs/v.mp4');
		// Frame zero is often black or a fade-in.
		assert.ok(asked[0].opts.time > 0);
	});

	test('falls back to the remote url when extraction fails', async () => {
		const t = load('thumbnails.js');
		t.__setThumbnailModule({
			getThumbnailAsync: async () => {
				throw new Error('unsupported codec');
			},
		});
		assert.equal(
			await t.localThumbnail('file:///docs/v.mp4', 'https://cdn/x.jpg'),
			'https://cdn/x.jpg',
		);
	});

	test('is a passthrough when the module is not installed', async () => {
		// Optional dependency: the app must behave exactly as it does today
		// until it is installed, not crash.
		const t = load('thumbnails.js');
		t.__setThumbnailModule(null);
		assert.equal(t.hasThumbnailSupport(), false);
		assert.equal(
			await t.localThumbnail('file:///docs/v.mp4', 'https://cdn/x.jpg'),
			'https://cdn/x.jpg',
		);
	});
});

describe('availability', () => {
	beforeEach(() => resetMocks());

	const withFiles = (present = []) => {
		resetMocks();
		const mock = createMockBlobUtil();
		present.forEach((p) => mock.files.set(p, Buffer.alloc(10)));
		installMocks({ 'react-native-blob-util': mock.blobUtil });
		return loadSrc('availability.js', { fresh: true });
	};

	test('marks an item available when the app-owned copy exists', async () => {
		const a = withFiles(['/docs/a.mp4']);
		const [item] = await a.annotateAvailability([
			{ id: '1', localPath: 'file:///docs/a.mp4', uri: 'file:///gone.mp4' },
		]);
		assert.equal(item.available, true);
	});

	test('marks an item missing when both copies are gone', async () => {
		// Permission auto-reset, a gallery deletion, or a storage cleaner.
		const a = withFiles([]);
		const [item] = await a.annotateAvailability([
			{ id: '1', localPath: 'file:///docs/a.mp4', uri: 'file:///docs/b.mp4' },
		]);
		assert.equal(item.available, false);
	});

	test('trusts a content:// uri it cannot stat', async () => {
		// MediaStore uris cannot be checked cheaply; the player's own fallback
		// chain handles a broken one, so guessing "missing" here would hide
		// videos that play perfectly well.
		const a = withFiles([]);
		const [item] = await a.annotateAvailability([
			{ id: '1', uri: 'content://media/external/video/media/42' },
		]);
		assert.equal(item.available, true);
	});

	test('never drops entries', async () => {
		// A file that vanished because permissions were reset comes back when
		// they are granted again. Deleting the history would be irreversible.
		const a = withFiles([]);
		const out = await a.annotateAvailability([
			{ id: '1', localPath: 'file:///x.mp4' },
			{ id: '2', localPath: 'file:///y.mp4' },
		]);
		assert.equal(out.length, 2);
	});

	test('counts what is missing', async () => {
		const a = withFiles(['/docs/a.mp4']);
		const out = await a.annotateAvailability([
			{ id: '1', localPath: 'file:///docs/a.mp4' },
			{ id: '2', localPath: 'file:///docs/b.mp4' },
		]);
		assert.equal(a.missingCount(out), 1);
	});
});

describe('grid layout', () => {
	const constants = load('constants.js');

	test('uses three columns so an ad fits beside a row of videos', () => {
		assert.equal(constants.LIBRARY_COLUMNS, 3);
	});

	test('card width accounts for every gap between columns', () => {
		// With two columns there was one gap; with three there are two. Getting
		// this wrong overflows the row and clips the last tile.
		const expected =
			(constants.SCREEN_W -
				constants.H_PAD * 2 -
				constants.GRID_GAP * (constants.LIBRARY_COLUMNS - 1)) /
			constants.LIBRARY_COLUMNS;
		assert.equal(constants.CARD_W, expected);
	});

	test('a full row of cards plus gaps fits the screen', () => {
		const rowWidth =
			constants.CARD_W * constants.LIBRARY_COLUMNS +
			constants.GRID_GAP * (constants.LIBRARY_COLUMNS - 1) +
			constants.H_PAD * 2;
		assert.ok(
			Math.abs(rowWidth - constants.SCREEN_W) < 1,
			`row is ${rowWidth} against a ${constants.SCREEN_W} screen`,
		);
	});
});
