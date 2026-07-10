class BrowserBridge {
	constructor() {
		this.listeners = [];

		this.webView = null;
	}

	attach(webView) {
		this.webView = webView;
	}

	detach() {
		this.webView = null;
	}

	send(script) {
		this.webView?.injectJavaScript(script);
	}

	subscribe(listener) {
		this.listeners.push(listener);

		return () => {
			this.listeners = this.listeners.filter((l) => l !== listener);
		};
	}

	emit(event) {
		this.listeners.forEach((listener) => {
			try {
				listener(event);
			} catch (e) {
				console.log(e);
			}
		});
	}
}

export default new BrowserBridge();
