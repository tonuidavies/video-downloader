// ==========================================
// Local thumbnails.
//
// Two problems with the remote thumbnail we scrape from the page:
//
//   * TikTok frequently exposes none, so those tiles were always the generic
//     film icon.
//   * Every platform's thumbnail url is signed and expires. Come back to the
//     library a few days later and the images stop loading, which is what made
//     old downloads look broken even when the video was fine.
//
// Extracting a frame from the file we already downloaded fixes both: it works
// for every platform, and it never expires because it lives on the device.
//
// expo-video-thumbnails is an optional dependency so the bundle still builds
// before it is installed — without it we simply fall back to the remote url,
// which is today's behaviour.
//
//     npx expo install expo-video-thumbnails
// ==========================================

let VideoThumbnails = null;
try {
	// eslint-disable-next-line global-require, import/no-unresolved
	VideoThumbnails = require('expo-video-thumbnails');
} catch (e) {
	VideoThumbnails = null;
}

/** Whether local extraction is available. */
export const hasThumbnailSupport = () => !!VideoThumbnails?.getThumbnailAsync;

/** For tests: swap the module without touching the require cache. */
export const __setThumbnailModule = (m) => {
	VideoThumbnails = m;
};

/** Grab a frame a little way in — frame zero is often black or a fade-in. */
const FRAME_AT_MS = 1000;

/**
 * Extract a still from a downloaded video.
 *
 * @param {string} fileUri  a file:// uri to the downloaded video
 * @param {string} [fallback] remote thumbnail url to use if extraction fails
 * @returns {Promise<string|null>} a uri suitable for <Image>, or the fallback
 */
export async function localThumbnail(fileUri, fallback = null) {
	if (!hasThumbnailSupport() || !fileUri) return fallback;
	try {
		const { uri } = await VideoThumbnails.getThumbnailAsync(fileUri, {
			time: FRAME_AT_MS,
			quality: 0.6,
		});
		return uri || fallback;
	} catch (e) {
		// Codec the extractor can't open, or a file that moved. The remote
		// thumbnail is still better than nothing.
		return fallback;
	}
}

/**
 * Best thumbnail for a saved item, preferring ones that cannot expire.
 *
 * Order: a previously extracted local still, then the remote url, then null so
 * the caller can render its placeholder.
 */
export function bestThumbnail(item) {
	return item?.localThumb || item?.thumbnail || null;
}
