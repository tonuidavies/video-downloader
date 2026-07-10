import MediaRepository from '../store/MediaRepository';
import MediaItem from '../models/MediaItem';
import MediaNormalizer from './MediaNormalizer';

class DetectorManager {
	handle(event) {
		if (!event || !event.payload) {
			return;
		}

		const rawUrl = event.payload.url;

		if (!rawUrl) {
			return;
		}

		const url = MediaNormalizer.normalize(rawUrl);

		const normalized = url.toLowerCase();

		if (!this.isSupported(normalized, event.type)) {
			return;
		}

		const media = new MediaItem({
			id: MediaNormalizer.id(url),

			url,

			platform: this.detectPlatform(normalized),

			type: this.detectType(normalized),

			title: this.detectTitle(normalized),

			source: event.type,
		});

		MediaRepository.add(media);

		console.log('========================');
		console.log('MEDIA ADDED');
		console.log(event.type);
		console.log(url);
		console.log('========================');
	}

	isSupported(url, eventType) {
		/*
		 * Ignore obvious static assets.
		 */

		if (
			url.includes('.css') ||
			url.includes('.js') ||
			url.includes('.json') ||
			url.includes('.svg') ||
			url.includes('.woff') ||
			url.includes('.woff2') ||
			url.includes('.ttf') ||
			url.includes('.png') ||
			url.includes('.jpg') ||
			url.includes('.jpeg') ||
			url.includes('.gif') ||
			url.includes('analytics') ||
			url.includes('doubleclick') ||
			url.includes('avatar') ||
			url.includes('profile_pic') ||
			url.includes('favicon')
		) {
			return false;
		}

		/*
		 * Ignore obvious audio resources.
		 */

		if (
			url.includes('audio') ||
			url.includes('.aac') ||
			url.includes('.mp3') ||
			url.includes('.opus')
		) {
			return false;
		}

		/*
		 * Ignore blob URLs.
		 * They cannot be downloaded directly.
		 */

		if (url.startsWith('blob:')) {
			return false;
		}

		/*
		 * Ignore poster images.
		 */

		if (eventType === 'VIDEO_POSTER') {
			return false;
		}

		/*
		 * Standard formats.
		 */

		if (
			url.includes('.mp4') ||
			url.includes('.m3u8') ||
			url.includes('.webm')
		) {
			return true;
		}

		/*
		 * TikTok CDN.
		 */

		if (
			url.includes('video/tos') ||
			url.includes('v16-webapp') ||
			url.includes('bytecdn') ||
			url.includes('byteoversea') ||
			url.includes('tiktokcdn')
		) {
			return true;
		}

		/*
		 * Instagram / Facebook CDN.
		 */

		if (url.includes('fbcdn.net') || url.includes('cdninstagram')) {
			return true;
		}

		/*
		 * YouTube / Google.
		 */

		if (url.includes('videoplayback')) {
			return true;
		}

		return false;
	}

	detectPlatform(url) {
		if (url.includes('instagram') || url.includes('fbcdn')) {
			return 'Instagram';
		}

		if (
			url.includes('tiktok') ||
			url.includes('video/tos') ||
			url.includes('v16-webapp') ||
			url.includes('bytecdn') ||
			url.includes('byteoversea') ||
			url.includes('tiktokcdn')
		) {
			return 'TikTok';
		}

		if (url.includes('facebook')) {
			return 'Facebook';
		}

		if (url.includes('youtube') || url.includes('videoplayback')) {
			return 'YouTube';
		}

		return 'Unknown';
	}

	detectType(url) {
		if (url.includes('.m3u8')) {
			return 'HLS';
		}

		if (url.includes('.webm')) {
			return 'WEBM';
		}

		return 'MP4';
	}

	detectTitle(url) {
		return `${this.detectPlatform(url)} Video`;
	}
}

export default new DetectorManager();
