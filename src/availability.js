// ==========================================
// Is a saved download still there?
//
// Library entries go stale for reasons outside the app's control:
//
//   * Android 11+ auto-resets permissions for apps you haven't opened in a
//     while. The MediaStore asset then becomes unreadable and the tile opens
//     on black — which matches "come back after a few days and nothing plays".
//   * The user deletes the video from their gallery app.
//   * A storage cleaner reclaims it.
//
// The app-private copy under DocumentDir survives all three, which is why the
// player prefers it. But if BOTH are gone, the honest answer is to say so
// rather than render a tile that opens on nothing.
// ==========================================
import ReactNativeBlobUtil from 'react-native-blob-util';

import { toPath } from './downloader';

const fs = ReactNativeBlobUtil.fs;

/**
 * Does a uri still point at a readable file?
 *
 * Only file:// paths can be checked cheaply. A `content://` MediaStore uri
 * cannot be stat'd, so it is treated as present and left to the player — the
 * fallback chain there already handles a broken one gracefully.
 */
export async function fileExists(uri) {
	if (!uri) return false;
	if (!String(uri).startsWith('file://') && String(uri).startsWith('content://')) {
		return true;
	}
	try {
		return await fs.exists(toPath(uri));
	} catch (e) {
		return false;
	}
}

/**
 * Mark each item with whether its media is still reachable.
 *
 * Adds `available: boolean`. Never removes anything — a file that vanished
 * because permissions were auto-reset comes back when the user grants them
 * again, so silently deleting the entry would lose their history for no reason.
 *
 * @param {Array} items
 * @returns {Promise<Array>} the same items, each with `available`
 */
export async function annotateAvailability(items = []) {
	return Promise.all(
		items.map(async (item) => {
			// Either copy being readable is enough to play it.
			const [local, asset] = await Promise.all([
				fileExists(item.localPath),
				fileExists(item.uri),
			]);
			return { ...item, available: local || asset };
		}),
	);
}

/** How many entries in the library can no longer be opened. */
export const missingCount = (items = []) =>
	items.filter((i) => i.available === false).length;
