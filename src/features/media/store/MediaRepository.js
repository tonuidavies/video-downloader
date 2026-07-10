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

	normalize(url) {
		if (!url) {
			return '';
		}

		try {
			const parsed = new URL(url);

			parsed.search = '';

			return parsed.toString();
		} catch (e) {
			return url;
		}
	}

	add(media) {
		const normalized = this.normalize(media.url);

		const exists = this.items.find(
			(item) => this.normalize(item.url) === normalized,
		);

		if (exists) {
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

	remove(id) {
		this.items = this.items.filter((item) => item.id !== id);

		this.notify();
	}

	removeAll() {
		this.clear();
	}
}

export default new MediaRepository();
