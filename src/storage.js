// ==========================================
// Thin, crash-safe AsyncStorage wrapper.
// ==========================================
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
	STORAGE_KEYS,
	DEFAULT_HOST,
	DOWNLOAD_CONNECTIONS,
} from './constants';

const getJSON = async (key, fallback) => {
	try {
		const raw = await AsyncStorage.getItem(key);
		return raw ? JSON.parse(raw) : fallback;
	} catch (e) {
		return fallback;
	}
};

const setJSON = async (key, value) => {
	try {
		await AsyncStorage.setItem(key, JSON.stringify(value));
	} catch (e) {}
};

export const loadConsent = async () => {
	try {
		return (await AsyncStorage.getItem(STORAGE_KEYS.consent)) === 'true';
	} catch (e) {
		return false;
	}
};
export const saveConsent = async () => {
	try {
		await AsyncStorage.setItem(STORAGE_KEYS.consent, 'true');
	} catch (e) {}
};

export const loadGallery = () => getJSON(STORAGE_KEYS.gallery, []);
export const saveGallery = (items) => setJSON(STORAGE_KEYS.gallery, items);

export const loadRating = (fallback) => getJSON(STORAGE_KEYS.rating, fallback);
export const saveRating = (state) => setJSON(STORAGE_KEYS.rating, state);

export const loadRecent = () => getJSON(STORAGE_KEYS.recent, []);
export const saveRecent = (links) => setJSON(STORAGE_KEYS.recent, links);

// The backend is a fallback now, so it is one full base URL — no separate port
// field to get out of sync with the scheme.
export const loadSettings = async () => {
	const fallback = {
		host: DEFAULT_HOST,
		connections: DOWNLOAD_CONNECTIONS,
	};
	try {
		const [host, conns] = await Promise.all([
			AsyncStorage.getItem(STORAGE_KEYS.host),
			AsyncStorage.getItem(STORAGE_KEYS.connections),
		]);
		const n = parseInt(conns, 10);
		return {
			host: host || DEFAULT_HOST,
			connections: Number.isFinite(n) && n >= 1 && n <= 8 ? n : DOWNLOAD_CONNECTIONS,
		};
	} catch (e) {
		return fallback;
	}
};

export const saveSettings = async (host, connections) => {
	try {
		await AsyncStorage.setItem(STORAGE_KEYS.host, String(host || DEFAULT_HOST));
		await AsyncStorage.setItem(
			STORAGE_KEYS.connections,
			String(connections || DOWNLOAD_CONNECTIONS),
		);
	} catch (e) {}
};
