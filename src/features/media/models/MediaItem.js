export default class MediaItem {
	constructor(data = {}) {
		this.id = data.id ?? Date.now();

		this.url = data.url ?? '';

		this.platform = data.platform ?? '';

		this.title = data.title ?? '';

		this.thumbnail = data.thumbnail ?? '';

		this.type = data.type ?? 'video';

		this.mime = data.mime ?? '';

		this.quality = data.quality ?? '';

		this.width = data.width ?? 0;

		this.height = data.height ?? 0;

		this.size = data.size ?? 0;

		this.audio = data.audio ?? false;

		this.video = data.video ?? true;
	}
}
