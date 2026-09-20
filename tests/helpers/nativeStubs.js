// ==========================================
// Minimal stand-ins for native modules that cannot load outside a device.
//
// Only the surface the app's *logic* modules touch is implemented — enough for
// constants.js, utils.js, capture.js, downloader.js and downloads.js to import
// cleanly. Component rendering is out of scope for this suite.
// ==========================================

const reactNative = {
	Dimensions: { get: () => ({ width: 390, height: 844 }) },
	Platform: { OS: 'android', select: (o) => o.android ?? o.default },
	StyleSheet: {
		create: (s) => s,
		absoluteFillObject: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
		flatten: (s) => s,
	},
	ToastAndroid: { show: () => {}, SHORT: 0 },
	Alert: { alert: () => {} },
	AppState: { addEventListener: () => ({ remove: () => {} }) },
	Animated: {
		Value: class {
			constructor(v) {
				this.v = v;
			}
		},
		spring: () => ({ start: () => {} }),
		View: 'Animated.View',
	},
	Keyboard: { dismiss: () => {} },
	View: 'View',
	Text: 'Text',
	TextInput: 'TextInput',
	TouchableOpacity: 'TouchableOpacity',
	ScrollView: 'ScrollView',
	FlatList: 'FlatList',
	ActivityIndicator: 'ActivityIndicator',
	Modal: 'Modal',
	Image: 'Image',
};

const googleAds = {
	TestIds: { INTERSTITIAL: 'test-interstitial', BANNER: 'test-banner' },
	BannerAd: 'BannerAd',
	BannerAdSize: { ANCHORED_ADAPTIVE_BANNER: 'anchored', MEDIUM_RECTANGLE: 'mrec' },
	InterstitialAd: { createForAdRequest: () => ({ addAdEventListener: () => () => {}, load: () => {}, show: () => {} }) },
	AdEventType: { LOADED: 'loaded', CLOSED: 'closed', ERROR: 'error' },
	default: () => ({ initialize: () => {} }),
};

const asyncStorage = (() => {
	const mem = new Map();
	return {
		default: {
			getItem: async (k) => (mem.has(k) ? mem.get(k) : null),
			setItem: async (k, v) => void mem.set(k, String(v)),
			removeItem: async (k) => void mem.delete(k),
			__mem: mem,
		},
	};
})();

const noop = () => {};

/** Modules stubbed for every test unless a test overrides them. */
const defaultStubs = {
	'react-native': reactNative,
	'react-native-google-mobile-ads': googleAds,
	'@react-native-async-storage/async-storage': asyncStorage,
	'expo-media-library': {
		requestPermissionsAsync: async () => ({ status: 'granted' }),
		createAssetAsync: async (uri) => ({ uri }),
		getAlbumAsync: async () => null,
		createAlbumAsync: async () => ({}),
		addAssetsToAlbumAsync: async () => {},
	},
	'expo-clipboard': { getStringAsync: async () => '' },
	'expo-haptics': { notificationAsync: noop, NotificationFeedbackType: { Success: 1 } },
	'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
	'expo-sharing': { isAvailableAsync: async () => true, shareAsync: async () => {} },
	'expo-status-bar': { StatusBar: 'StatusBar' },
	'expo-store-review': {
		isAvailableAsync: async () => true,
		hasAction: async () => true,
		requestReview: async () => {},
	},
	'react-native-webview': { WebView: 'WebView' },
	'react-native-safe-area-context': {
		SafeAreaProvider: 'SafeAreaProvider',
		SafeAreaView: 'SafeAreaView',
	},
	'@expo/vector-icons': { MaterialIcons: 'MaterialIcons' },
};

module.exports = { defaultStubs, reactNative, googleAds };
