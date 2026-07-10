class MediaDetector {
	constructor() {
		this.media = new Map();
	}

	clear() {
		this.media.clear();
	}

	process(message) {
		if (!message || !message.type) {
			return null;
		}

		switch (message.type) {
			case 'VIDEO_ELEMENT':
				return this.addVideo(message.payload);

			case 'IMAGE_ELEMENT':
				return this.addImage(message.payload);

			case 'RESOURCE':
				return this.addResource(message.payload);

			case 'FETCH':
				return this.addFetch(message.payload);

			case 'XHR':
                return this.addXHR(message.payload);
            
			case 'NETWORK_URL':
				return this.detect(message.payload.url);

			default:
				return null;
		}
	}

	addVideo(video) {
		if (!video?.src) return null;

		return this.store({
			type: 'VIDEO',

			url: video.src,

			poster: video.poster,

			duration: video.duration,
		});
	}

	addImage(image) {
		if (!image?.src) return null;

		return this.store({
			type: 'IMAGE',

			url: image.src,
		});
	}

	addFetch(fetch) {
		if (!fetch?.url) return null;

		return this.detect(fetch.url);
	}

	addXHR(xhr) {
		if (!xhr?.url) return null;

		return this.detect(xhr.url);
	}

	addResource(resource) {
		if (!resource?.url) return null;

		return this.detect(resource.url);
	}

	detect(url) {
		const lower = url.toLowerCase();

		if (lower.includes('.mp4')) {
			return this.store({
				type: 'MP4',

				url,
			});
		}

		if (lower.includes('.m3u8')) {
			return this.store({
				type: 'HLS',

				url,
			});
		}

		if (lower.includes('.mpd')) {
			return this.store({
				type: 'DASH',

				url,
			});
		}

		if (lower.startsWith('blob:')) {
			return this.store({
				type: 'BLOB',

				url,
			});
		}

		return this.store({
			type: 'RESOURCE',

			url,
		});
	}

	store(item) {
		if (!item.url) {
			return null;
		}

		this.media.set(item.url, item);

		return item;
	}

	getAll() {
		return [...this.media.values()];
	}

	getVideos() {
		return this.getAll().filter(
			(item) =>
				item.type === 'VIDEO' ||
				item.type === 'MP4' ||
				item.type === 'DASH' ||
				item.type === 'HLS',
		);
	}
}

export default new MediaDetector();
