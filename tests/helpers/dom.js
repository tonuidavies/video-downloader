// ==========================================
// A DOM small enough to run the injected capture script against.
//
// Not a real DOM — just the handful of APIs capture.js touches, so we can
// assert what the script would post back from a given page.
// ==========================================

const el = (o = {}) => ({
	content: null,
	src: '',
	currentSrc: '',
	textContent: '',
	getElementsByTagName: () => [],
	...o,
});

/**
 * @param {object} page
 * @param {string} page.href
 * @param {Record<string,string>} [page.meta]      property -> content
 * @param {string[]} [page.jsonBlocks]             <script type="application/json"> bodies
 * @param {Record<string,string>} [page.scriptsById] id -> textContent, for
 *        hydration blobs like SIGI_STATE / __UNIVERSAL_DATA_FOR_REHYDRATION__
 * @param {string[]} [page.videoSrcs]              <video> currentSrc values
 * @param {string[]} [page.resources]              Resource Timing entries
 * @param {string} [page.cookie]
 * @param {boolean} [page.useMediaSource]          simulate a DASH/MSE player
 * @returns {{sandbox: object, posted: object[]}}
 */
function createPage({
	href,
	meta = {},
	jsonBlocks = [],
	scriptsById = {},
	videoSrcs = [],
	resources = [],
	cookie = '',
	title = '',
	useMediaSource = false,
} = {}) {
	const posted = [];

	const document = {
		cookie,
		title,
		documentElement: {},
		querySelector: (sel) => {
			const m = /\[(?:property|name)="([^"]+)"\]/.exec(sel);
			if (!m) return null;
			const v = meta[m[1]];
			return v == null ? null : el({ content: v });
		},
		querySelectorAll: (sel) =>
			sel.includes('application/json')
				? jsonBlocks.map((t) => el({ textContent: t }))
				: [],
		getElementById: (id) =>
			Object.prototype.hasOwnProperty.call(scriptsById, id)
				? el({ textContent: scriptsById[id] })
				: null,
		getElementsByTagName: (tag) =>
			tag === 'video' ? videoSrcs.map((s) => el({ currentSrc: s })) : [],
		addEventListener: () => {},
	};

	function MutationObserver() {
		this.observe = () => {};
		this.disconnect = () => {};
	}

	function XMLHttpRequest() {}
	XMLHttpRequest.prototype = { open() {}, addEventListener() {} };

	function MediaSource() {}
	MediaSource.prototype = { addSourceBuffer: () => ({}) };

	const sandbox = {
		location: { href },
		document,
		performance: { getEntriesByType: () => resources.map((name) => ({ name })) },
		MutationObserver,
		XMLHttpRequest,
		MediaSource: useMediaSource ? MediaSource : undefined,
		// The script's decaying poll would keep the test alive; one pass is enough
		// because createPage builds a fully-hydrated page.
		setInterval: () => 0,
		clearInterval: () => {},
		setTimeout: (fn, ms) => setTimeout(fn, ms),
		ReactNativeWebView: {
			postMessage: (m) => {
				try {
					posted.push(JSON.parse(m));
				} catch (e) {
					posted.push({ __unparseable: m });
				}
			},
		},
	};

	sandbox.window = sandbox;
	sandbox.window.addEventListener = () => {};
	sandbox.window.fetch = undefined;

	return { sandbox, posted };
}

module.exports = { createPage };
