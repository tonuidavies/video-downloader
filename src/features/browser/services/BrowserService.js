class BrowserService {
	constructor() {
		this.webView = null;
	}

	attach(webView) {
		this.webView = webView;
	}

	goBack() {
		this.webView?.goBack();
	}

	goForward() {
		this.webView?.goForward();
	}

	reload() {
		this.webView?.reload();
	}

	inject(script) {
		this.webView?.injectJavaScript(script);
	}
}

export default new BrowserService();
