// ==========================================
// Video Downloader — root orchestrator.
//
// Three tabs, mirroring how a download actually moves through the app:
//   Browse   → find it        (client-side capture)
//   Progress → watch it land  (segmented parallel engine)
//   Finished → keep it        (gallery)
//
// The download queue lives in <DownloadsProvider> above the tabs, so switching
// tabs, dismissing sheets, or opening the player never interrupts a transfer.
// ==========================================
import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
	View,
	Text,
	TouchableOpacity,
	ActivityIndicator,
	StyleSheet,
	Platform,
	Modal,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as Sharing from 'expo-sharing';
import { MaterialIcons } from '@expo/vector-icons';

import { COLORS, APP_NAME, buildApiUrl } from './src/constants';
import {
	loadConsent,
	saveConsent,
	loadGallery,
	saveGallery,
	loadSettings,
	saveSettings,
} from './src/storage';
import { toast } from './src/toast';
import { AnchoredBanner } from './src/ui';
import { useInterstitialGate } from './src/ads';
import { DownloadsProvider, useDownloads } from './src/downloads';
import ConsentGate from './src/ConsentGate';
import HomeScreen from './src/HomeScreen';
import LibraryScreen from './src/LibraryScreen';
import ProgressScreen from './src/ProgressScreen';
import SettingsSheet from './src/SettingsSheet';
import PlayerModal from './src/PlayerModal';

const LOGO = require('./assets/icon.png');

const TABS = { BROWSE: 'BROWSE', PROGRESS: 'PROGRESS', FINISHED: 'FINISHED' };

export default function App() {
	const [ready, setReady] = useState(false);
	const [consented, setConsented] = useState(false);

	const [host, setHost] = useState('');
	const [connections, setConnections] = useState(4);
	const [showSettings, setShowSettings] = useState(false);

	const [items, setItems] = useState([]);
	// Mirrors `items` so callbacks can read the current list without depending
	// on it (which would re-create them, and the download manager holds them).
	const itemsRef = useRef([]);
	useEffect(() => {
		itemsRef.current = items;
	}, [items]);

	const { maybeShowAd } = useInterstitialGate();

	// ---- boot ----
	useEffect(() => {
		(async () => {
			const [c, g, s] = await Promise.all([
				loadConsent(),
				loadGallery(),
				loadSettings(),
			]);
			setConsented(c);
			setItems(g);
			setHost(s.host);
			setConnections(s.connections);
			setReady(true);
		})();
	}, []);

	const acceptConsent = useCallback(async () => {
		setConsented(true);
		await saveConsent();
	}, []);

	// Called by the download manager the moment a file lands on disk.
	// Persist outside the state updater — updaters must stay pure, and React 19
	// StrictMode double-invokes them in dev (two AsyncStorage writes per change).
	const commitItems = useCallback((next) => {
		setItems(next);
		saveGallery(next);
	}, []);

	const handleDownloadComplete = useCallback(
		(item) => {
			commitItems([
				item,
				...itemsRef.current.filter((d) => d.id !== item.id),
			]);
			// Fire-and-forget: never blocks or delays the download itself.
			maybeShowAd();
		},
		[commitItems, maybeShowAd],
	);

	const removeItem = useCallback(
		(item) => commitItems(itemsRef.current.filter((d) => d.id !== item.id)),
		[commitItems],
	);

	const shareItem = useCallback(async (uri) => {
		if (!uri) return;
		try {
			if (await Sharing.isAvailableAsync())
				await Sharing.shareAsync(uri, { mimeType: 'video/*' });
			else toast('Sharing is not available.');
		} catch (e) {
			toast('Could not share this item.');
		}
	}, []);

	const saveSettingsHandler = useCallback(async (h, c) => {
		setHost(h);
		setConnections(c);
		await saveSettings(h, c);
		setShowSettings(false);
		toast('Settings saved');
	}, []);

	if (!ready) {
		return (
			<View style={[styles.container, styles.center]}>
				<ActivityIndicator color={COLORS.primary} size='large' />
			</View>
		);
	}

	if (!consented) {
		return (
			<SafeAreaProvider>
				<ConsentGate logo={LOGO} onAccept={acceptConsent} />
			</SafeAreaProvider>
		);
	}

	return (
		<SafeAreaProvider>
			<DownloadsProvider onComplete={handleDownloadComplete}>
				<Shell
					apiUrl={buildApiUrl(host)}
					connections={connections}
					items={items}
					onShare={shareItem}
					onRemove={removeItem}
					showSettings={showSettings}
					setShowSettings={setShowSettings}
					host={host}
					onSaveSettings={saveSettingsHandler}
				/>
			</DownloadsProvider>
		</SafeAreaProvider>
	);
}

/**
 * Everything below the provider. Split out so the tab bar can read live queue
 * state (`useDownloads`) for its badge.
 */
function Shell({
	apiUrl,
	connections,
	items,
	onShare,
	onRemove,
	showSettings,
	setShowSettings,
	host,
	onSaveSettings,
}) {
	const [tab, setTab] = useState(TABS.BROWSE);
	const [selected, setSelected] = useState(null);
	const { activeCount } = useDownloads();

	const goToProgress = useCallback(() => setTab(TABS.PROGRESS), []);

	return (
		<SafeAreaView style={styles.container}>
			<StatusBar style='light' />

			<View style={styles.topNav}>
				<View style={styles.brand}>
					<MaterialIcons name='download' size={24} color={COLORS.primary} />
					<Text style={styles.brandText}>{APP_NAME.toUpperCase()}</Text>
				</View>
				<TouchableOpacity onPress={() => setShowSettings(true)}>
					<MaterialIcons name='settings' size={24} color={COLORS.textDim} />
				</TouchableOpacity>
			</View>

			{/* All three stay mounted: unmounting Browse would tear down the WebView
			    and lose the captured media every time you peek at Progress. */}
			<View style={{ flex: 1 }}>
				<Page active={tab === TABS.BROWSE}>
					<HomeScreen
						active={tab === TABS.BROWSE}
						apiUrl={apiUrl}
						logo={LOGO}
						connections={connections}
						onGoToProgress={goToProgress}
					/>
				</Page>
				<Page active={tab === TABS.PROGRESS}>
					<ProgressScreen />
				</Page>
				<Page active={tab === TABS.FINISHED}>
					<LibraryScreen
						items={items}
						onOpenSettings={() => setShowSettings(true)}
						onOpen={setSelected}
						onShare={onShare}
						onRemove={onRemove}
					/>
				</Page>
			</View>

			<AnchoredBanner />

			<View style={styles.bottomNav}>
				<TabButton
					icon='explore'
					label='Browse'
					active={tab === TABS.BROWSE}
					onPress={() => setTab(TABS.BROWSE)}
				/>
				<TabButton
					icon='downloading'
					label='Progress'
					badge={activeCount}
					active={tab === TABS.PROGRESS}
					onPress={() => setTab(TABS.PROGRESS)}
				/>
				<TabButton
					icon='video-library'
					label='Finished'
					active={tab === TABS.FINISHED}
					onPress={() => setTab(TABS.FINISHED)}
				/>
			</View>

			<Modal
				visible={!!selected}
				animationType='slide'
				onRequestClose={() => setSelected(null)}>
				{selected && (
					<PlayerModal
						key={selected.id}
						item={selected}
						onClose={() => setSelected(null)}
						onShare={onShare}
					/>
				)}
			</Modal>

			<SettingsSheet
				visible={showSettings}
				host={host}
				connections={connections}
				onClose={() => setShowSettings(false)}
				onSave={onSaveSettings}
			/>
		</SafeAreaView>
	);
}

/**
 * A tab page that stays mounted when it isn't the active tab.
 *
 * Unmounting Browse would tear down the WebView and lose the captured media on
 * every peek at Progress, so hidden pages are moved off-screen instead. The move
 * uses `translateX`, NOT `left`: `left` fights the absolute-fill `right: 0` and
 * stretches the page to (screen + offset) wide, which reflows the WebView to a
 * ~10000px viewport and flips mobile sites into desktop layout.
 *
 * `pointerEvents="none"` is what actually blocks touches — on Android an
 * `opacity: 0` view is still hit-testable, so taps would otherwise fall through
 * to the hidden browser.
 */
function Page({ active, children }) {
	return (
		<View
			style={[styles.page, !active && styles.pageHidden]}
			pointerEvents={active ? 'auto' : 'none'}
			needsOffscreenAlphaCompositing={false}>
			{children}
		</View>
	);
}

function TabButton({ icon, label, active, onPress, badge = 0 }) {
	const color = active ? COLORS.primary : COLORS.textDim;
	return (
		<TouchableOpacity style={styles.tab} onPress={onPress}>
			<View>
				<MaterialIcons name={icon} size={26} color={color} />
				{badge > 0 && (
					<View style={styles.tabBadge}>
						<Text style={styles.tabBadgeText}>{badge > 9 ? '9+' : badge}</Text>
					</View>
				)}
			</View>
			<Text style={[styles.tabLabel, { color }]}>{label}</Text>
		</TouchableOpacity>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1, backgroundColor: COLORS.background },
	center: { justifyContent: 'center', alignItems: 'center' },
	page: { ...StyleSheet.absoluteFillObject },
	// translateX preserves the page's measured width (see <Page/>); opacity and
	// zIndex keep it invisible and behind the active tab.
	pageHidden: {
		opacity: 0,
		zIndex: -1,
		transform: [{ translateX: 10000 }],
	},
	topNav: {
		flexDirection: 'row',
		alignItems: 'center',
		justifyContent: 'space-between',
		paddingHorizontal: 20,
		paddingVertical: 14,
		backgroundColor: COLORS.background,
		borderBottomWidth: 1,
		borderBottomColor: COLORS.border,
	},
	brand: { flexDirection: 'row', alignItems: 'center' },
	brandText: {
		fontSize: 17,
		fontWeight: '900',
		color: COLORS.textMain,
		letterSpacing: 1.5,
		marginLeft: 6,
	},
	bottomNav: {
		flexDirection: 'row',
		backgroundColor: COLORS.background,
		borderTopWidth: 1,
		borderTopColor: COLORS.border,
		paddingVertical: 12,
		paddingBottom: Platform.OS === 'ios' ? 24 : 12,
	},
	tab: { flex: 1, alignItems: 'center', justifyContent: 'center' },
	tabLabel: { fontSize: 11, marginTop: 6, fontWeight: '800', letterSpacing: 0.5 },
	tabBadge: {
		position: 'absolute',
		top: -5,
		right: -10,
		minWidth: 17,
		height: 17,
		paddingHorizontal: 4,
		borderRadius: 9,
		backgroundColor: COLORS.tertiary,
		justifyContent: 'center',
		alignItems: 'center',
	},
	tabBadgeText: { color: '#000', fontSize: 10, fontWeight: '900' },
});
