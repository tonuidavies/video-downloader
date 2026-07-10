class MediaRepository {
	constructor() {
		this.listeners = [];
		this.items = [];
	}

	subscribe(listener) {
		this.listeners.push(listener);

		listener([...this.items]);

		return () => {
			this.listeners = this.listeners.filter((item) => item !== listener);
		};
	}

	notify() {
		this.listeners.forEach((listener) => {
			listener([...this.items]);
		});
	}

	clear() {
		this.items = [];
		this.notify();
	}

	add(media) {
		if (this.items.find((item) => item.url === media.url)) {
			return;
		}

		this.items.push(media);

		this.notify();
	}

	getItems() {
		return [...this.items];
	}

	count() {
		return this.items.length;
	}

	first() {
		return this.items[0];
	}
}

export default new MediaRepository();
