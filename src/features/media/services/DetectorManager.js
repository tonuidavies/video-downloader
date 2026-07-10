import MediaRepository from '../store/MediaRepository';

import MediaItem from '../models/MediaItem';

class DetectorManager {
	handle(event) {
		const url = event?.payload?.url;

		if (!url) return;

		const lower = url.toLowerCase();

		if (
			lower.includes('.css') ||
			lower.includes('.js') ||
			lower.includes('.json') ||
			lower.includes('analytics') ||
			lower.includes('doubleclick') ||
			lower.includes('avatar') ||
			lower.includes('profile_pic')
		) {
			return;
		}

		if (
			lower.includes('.mp4') ||
			lower.includes('.m3u8') ||
			lower.includes('.webm')
		) {
			const media = new MediaItem({
				url,

				platform: this.detectPlatform(url),

				type: this.detectType(url),

				title: this.detectPlatform(url) + ' Video',
			});

			MediaRepository.add(media);

			console.log('MEDIA ADDED');
		}
	}

	detectPlatform(url) {
		if (url.includes('instagram')) return 'Instagram';

		if (url.includes('tiktok')) return 'TikTok';

		if (url.includes('facebook')) return 'Facebook';

		return 'Unknown';
	}

	detectType(url) {
		if (url.includes('.m3u8')) return 'HLS';

		if (url.includes('.webm')) return 'WEBM';

		return 'MP4';
	}
}

export default new DetectorManager();
