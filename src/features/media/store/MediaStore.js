class MediaStore {
	constructor() {
		this.listeners = [];

		this.media = [];
	}

	subscribe(listener) {
		this.listeners.push(listener);

		listener(this.media);

		return () => {
			this.listeners = this.listeners.filter((l) => l !== listener);
		};
	}

	notify() {
		this.listeners.forEach((listener) => listener([...this.media]));
	}

	clear() {
		this.media = [];

		this.notify();
	}

	add(item) {
		const exists = this.media.find((media) => media.url === item.url);

		if (exists) {
			return;
		}

		this.media.push(item);

		this.notify();
	}
}

export default new MediaStore();
