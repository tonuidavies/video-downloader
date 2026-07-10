class BrowserEngine {
	constructor() {
		this.listeners = [];

		this.state = {
			url: 'https://www.google.com',

			title: '',

			progress: 1,

			loading: false,

			canGoBack: false,

			canGoForward: false,
		};
	}

	subscribe(listener) {
		this.listeners.push(listener);

		listener(this.state);

		return () => {
			this.listeners = this.listeners.filter((l) => l !== listener);
		};
	}

	notify() {
		this.listeners.forEach((listener) =>
			listener({
				...this.state,
			}),
		);
	}

	navigate(url) {
		this.state.url = url;

		this.notify();
	}

	setProgress(progress) {
		this.state.progress = progress;

		this.notify();
	}

	updateNavigation(state) {
		this.state.url = state.url;

		this.state.title = state.title;

		this.state.canGoBack = state.canGoBack;

		this.state.canGoForward = state.canGoForward;

		this.notify();
	}
}

export default new BrowserEngine();
