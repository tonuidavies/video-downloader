// ==========================================
// Browse: in-app browser with client-side capture.
//
// The fast path never touches our backend. Injected JS (see capture.js) watches
// the page and posts the real CDN url to the app; we probe it for size, arm the
// download button, and hand the url to the segmented engine, which pulls it in
// parallel straight from the CDN.
//
// The backend is a fallback only, for pages the client genuinely cannot read
// (DASH/MSE, HLS, hard-blocked embeds). The capture script reports an `mse` or
// `hls` signal the instant it sees one, so we escalate immediately rather than
// burning a timeout.
// ==========================================
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
	View,
	Text,
	TextInput,
	TouchableOpacity,
	ScrollView,
	ActivityIndicator,
	StyleSheet,
	Keyboard,
	AppState,
	Animated,
	Alert,
} from 'react-native';
import { WebView } from 'react-native-webview';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import * as MediaLibrary from 'expo-media-library';
import { MaterialIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';

import {
	COLORS,
	APP_NAME,
	SUPPORTED_PLATFORMS,
	SCREENSHOT_MODE,
	BACKEND_FALLBACK_MS,
	ENABLE_SEGMENT_STREAMS,
} from './constants';
import {
	buildFormats,
	humanSize,
	qualityLabel,
	normalizeUrl,
	isHttpUrl,
	isYouTube,
	looksLikeSupportedLink,
} from './utils';
import {
	INJECTED_JS,
	MOBILE_UA,
	parseCaptureMessage,
	parseDiagMessage,
	mediaFromCapture,
	isBackendSignal,
	cdnHeaders,
	ARM_THRESHOLD,
} from './capture';
import { probeRemote } from './downloader';
import { tweetIdFrom, resolveTweetVideo } from './twitter';
import { withNativeCookies } from './cookies';
import { parseBridgeMessage } from './webviewBridge';
import {
	handleBridgeMessage,
	setBridgeInjector,
	setBridgeActivityListener,
} from './bridgeDownloader';
import { extractMedia } from './api';
import { useDownloads } from './downloads';
import { Logo, Thumb } from './ui';
import NativeAdCard from './NativeAdCard';
import { toast } from './toast';

/**
 * Where the sheet starts its slide-in from.
 *
 * Only ever an animation start point now — the sheet is unmounted when closed,
 * so this number can never leave part of it on screen.
 */
const SHEET_HIDDEN_Y = 600;

/**
 * Address bar.
 *
 * Declared at module scope on purpose. Defining it inside HomeScreen's render
 * would give React a new component type on every keystroke, remounting the
 * TextInput and dropping focus mid-typing.
 */
function AddressBar({
	leading,
	value,
	onChangeText,
	onSubmit,
	onClear,
	onPaste,
}) {
	return (
		<View style={styles.addressBar}>
			{leading}
			<TextInput
				style={styles.addressInput}
				placeholder='Search or paste a link…'
				placeholderTextColor={COLORS.textDim}
				value={value}
				onChangeText={onChangeText}
				onSubmitEditing={onSubmit}
				autoCapitalize='none'
				autoCorrect={false}
				returnKeyType='go'
			/>
			{value.length > 0 ? (
				<View style={styles.addressActions}>
					<TouchableOpacity onPress={onClear} style={styles.clearBtn}>
						<MaterialIcons name='close' size={20} color={COLORS.textDim} />
					</TouchableOpacity>
					<TouchableOpacity onPress={onSubmit} style={styles.goBtn}>
						<MaterialIcons name='arrow-forward' size={20} color='#fff' />
					</TouchableOpacity>
				</View>
			) : (
				<TouchableOpacity onPress={onPaste} style={styles.pasteBtn}>
					<MaterialIcons name='content-paste' size={18} color={COLORS.primary} />
					<Text style={styles.pasteText}>Paste</Text>
				</TouchableOpacity>
			)}
		</View>
	);
}

export default function HomeScreen({
	active = true,
	apiUrl,
	logo,
	connections,
	onGoToProgress,
}) {
	const [browserUrl, setBrowserUrl] = useState(null);
	const [urlInput, setUrlInput] = useState('');
	const [clipSuggestion, setClipSuggestion] = useState(null);

	const [fetching, setFetching] = useState(false);
	const [media, setMedia] = useState(null);
	const [probe, setProbe] = useState(null); // { size, acceptsRanges } for format 0
	const [showSheet, setShowSheet] = useState(false);
	const [ack, setAck] = useState(false);
	const [pickedFormat, setPickedFormat] = useState(0);
	const nudgeAnim = useRef(new Animated.Value(0)).current;
	// True while a download is being fetched by the page itself. The WebView
	// must stay mounted for that — it is the thing holding the session.
	const [bridgeBusy, setBridgeBusy] = useState(false);

	const webRef = useRef(null);

	const { enqueue, activeCount } = useDownloads();

	const lastExtractedUrl = useRef('');
	const lastClip = useRef('');
	// Where the browser actually is right now, which is NOT browserUrl.
	//
	// browserUrl is only set when you open a link. The WebView is unmounted
	// whenever the Browse tab is hidden (it holds a lot of memory while a video
	// page is playing), and on remount it reloaded `browserUrl` — the page you
	// first opened. So every trip to Progress and back dropped you at the same
	// place, no matter how far you had browsed. This ref is what gets restored.
	const currentUrlRef = useRef(null);
	const rescansRef = useRef(0);
	// True once this page has told us it runs an MSE/HLS player, which changes
	// what a "nothing found yet" message should say.
	const sawSignalRef = useRef(false);
	// Last few capture messages, newest first, and the latest heartbeat. The
	// heartbeat's ABSENCE is itself a finding: it means the script never ran.
	const seenRef = useRef([]);
	const diagRef = useRef(null);
	const slideAnim = useRef(new Animated.Value(SHEET_HIDDEN_Y)).current;
	// Mirrors showSheet for the onLayout handler, which must not re-run the
	// animation just to read current state.
	const showSheetRef = useRef(false);

	const mediaRef = useRef(null);
	const fetchingRef = useRef(false);
	const pageUrlRef = useRef('');
	const bestRef = useRef({ key: '', rank: 0 });
	const fallbackTimerRef = useRef(null);
	const probeSeqRef = useRef(0);
	// Lets the WebView message handler call the extractor without re-subscribing
	// the handler (and therefore reloading the WebView) on every render.
	const extractRef = useRef(() => {});

	useEffect(() => {
		mediaRef.current = media;
	}, [media]);
	useEffect(() => {
		fetchingRef.current = fetching;
	}, [fetching]);
	useEffect(() => {
		showSheetRef.current = showSheet;
	}, [showSheet]);

	// What the WebView should load when it mounts.
	//
	// Deliberately a state value that changes ONLY when the browser opens a new
	// link or the tab becomes visible again. Feeding it the live url on every
	// render would make react-native-webview reload the page it is already on.
	const [mountUrl, setMountUrl] = useState(null);
	useEffect(() => {
		if (!browserUrl) {
			setMountUrl(null);
			return;
		}
		if (active) setMountUrl(currentUrlRef.current || browserUrl);
	}, [active, browserUrl]);

	useEffect(
		() => () => {
			if (fallbackTimerRef.current) clearTimeout(fallbackTimerRef.current);
		},
		[],
	);

	// ---- clipboard ---------------------------------------------------------
	const checkClipboard = useCallback(async () => {
		try {
			const text = (await Clipboard.getStringAsync())?.trim();
			if (!text || text === lastClip.current) return;
			if (looksLikeSupportedLink(text) && text !== browserUrl) {
				lastClip.current = text;
				setClipSuggestion(text);
			}
		} catch (e) {}
	}, [browserUrl]);

	useEffect(() => {
		checkClipboard();
		const sub = AppState.addEventListener('change', (s) => {
			if (s === 'active') checkClipboard();
		});
		return () => sub.remove();
	}, [checkClipboard]);

	// The sheet is MOUNTED only while it is open (see the render), so this only
	// ever animates it in. Hiding is not an animation any more.
	//
	// Two attempts at hiding it by sliding it off-screen have now reached you
	// with the sheet still visible: first a hardcoded 600px, then the measured
	// height. Both depend on a number being right at the moment it is read, and
	// on a device that number can be stale, mid-layout, or measured before the
	// content settles. Not rendering has no such failure mode.
	useEffect(() => {
		if (!showSheet) return;
		slideAnim.setValue(SHEET_HIDDEN_Y);
		Animated.spring(slideAnim, {
			toValue: 0,
			friction: 9,
			tension: 55,
			useNativeDriver: true,
		}).start();
	}, [showSheet, slideAnim]);

	// A single downward nudge when the sheet opens. Enough to read the button as
	// an action without turning into a distraction that loops forever.
	useEffect(() => {
		if (!showSheet) return;
		nudgeAnim.setValue(0);
		Animated.sequence([
			Animated.delay(280),
			Animated.timing(nudgeAnim, {
				toValue: 6,
				duration: 220,
				useNativeDriver: true,
			}),
			Animated.spring(nudgeAnim, {
				toValue: 0,
				friction: 4,
				tension: 120,
				useNativeDriver: true,
			}),
		]).start();
	}, [showSheet, nudgeAnim]);

	// A new page means a new set of formats; keep the selection in range.
	useEffect(() => {
		setPickedFormat(0);
	}, [media]);

	// =====================================================================
	// BACKEND EXTRACTION (fallback)
	// =====================================================================
	const triggerExtraction = useCallback(
		async (targetUrl, { manual = false } = {}) => {
			if (!targetUrl || targetUrl.startsWith('about:')) return;
			if (isYouTube(targetUrl)) {
				if (manual) toast('YouTube is not supported.');
				return;
			}
			if (
				!manual &&
				mediaRef.current?._source === 'client' &&
				mediaRef.current?.sourceUrl === targetUrl
			)
				return;
			if (!manual && targetUrl === lastExtractedUrl.current) return;

			lastExtractedUrl.current = targetUrl;
			setFetching(true);
			if (manual) {
				setMedia(null);
				setShowSheet(false);
			}
			try {
				const raw = await extractMedia(apiUrl, targetUrl);
				const formats = buildFormats(raw);
				if (!formats.length) {
					if (manual) toast('No downloadable media found on this page.');
					return;
				}
				// Client won the race while we were waiting — keep its direct url.
				if (
					!manual &&
					mediaRef.current?._source === 'client' &&
					mediaRef.current?.sourceUrl === targetUrl
				)
					return;

				setAck(false);
				setMedia({ ...raw, formats, sourceUrl: targetUrl, _source: 'backend' });
				if (manual) setShowSheet(true);
			} catch (e) {
				if (manual) toast(e.message || 'Could not find media here.');
			} finally {
				setFetching(false);
			}
		},
		[apiUrl],
	);

	useEffect(() => {
		extractRef.current = triggerExtraction;
	}, [triggerExtraction]);

	// =====================================================================
	// SIZE PROBE — gives the sheet a real "14.42 MB" before you commit, and
	// tells us whether the CDN will let us split the file into parallel ranges.
	// =====================================================================
	const runProbe = useCallback(async (fmt) => {
		probeSeqRef.current += 1;
		const seq = probeSeqRef.current;
		setProbe(null);
		if (!fmt?.url) return;
		try {
			const info = await probeRemote(fmt.directUrl || fmt.url, fmt.headers || {});
			if (seq !== probeSeqRef.current) return; // a newer page won
			if (info?.size > 0) setProbe(info);
		} catch (e) {}
	}, []);

	useEffect(() => {
		const fmt = media?.formats?.[0];
		if (fmt) runProbe(fmt);
		else setProbe(null);
	}, [media, runProbe]);

	// =====================================================================
	// CLIENT-SIDE CAPTURE
	// =====================================================================
	// Keep the WebView mounted while the page is fetching a download for us.
	useEffect(() => {
		setBridgeActivityListener(setBridgeBusy);
		return () => setBridgeActivityListener(null);
	}, []);

	const handleWebMessage = useCallback((event) => {
		const raw = event?.nativeEvent?.data;

		// Download-bridge traffic (chunks of a video the page is fetching for us)
		// shares the message channel with capture. Route it first — it is by far
		// the highest-volume producer.
		const bridge = parseBridgeMessage(raw);
		if (bridge) {
			handleBridgeMessage(bridge);
			return;
		}

		// Heartbeat: not a candidate, just what the page looks like.
		const d = parseDiagMessage(raw);
		if (d) {
			diagRef.current = d;
			return;
		}

		const cand = parseCaptureMessage(raw);

		// Record BEFORE the null check, so the readout shows what the page
		// OFFERED, not just what survived. Recording only parsed candidates
		// makes "nothing captured" cover two opposite problems: the page sent
		// nothing, and the page sent plenty that we threw away.
		if (!cand) {
			let kind = '?';
			try {
				kind = JSON.parse(raw)?.kind || '?';
			} catch (e) {}
			seenRef.current = [
				{ kind, rank: 0, rejected: true, url: null },
				...seenRef.current,
			].slice(0, 12);
			return;
		}
		seenRef.current = [
			{ kind: cand.kind, rank: cand.rank, signal: !!cand.signal, url: cand.url },
			...seenRef.current,
		].slice(0, 12);

		const pageUrl = pageUrlRef.current;
		if (!pageUrl) return;

		// Nothing the client can turn into a file yet.
		//
		// With segment streaming on, a .m3u8/.mpd usually appears on the wire a
		// moment later and is assembled locally, so we only start the fallback
		// clock. With it off, this is the old behaviour: go to the backend now.
		if (cand.signal || isBackendSignal(cand.kind)) {
			// The page runs an MSE/HLS player. That is not a failure — it means
			// the real urls appear on the wire once playback starts, which is
			// what the rescan message tells the user.
			sawSignalRef.current = true;
			// Start the clock rather than calling the server on the spot. The
			// signal fires when a PLAYER is detected, before the page has
			// requested any media, so going straight to the backend pre-empts the
			// capture that would have succeeded a moment later.
			if (!mediaRef.current && !fetchingRef.current) armFallbackTimer(pageUrl);
			return;
		}

		if (cand.rank < ARM_THRESHOLD) return;

		// Track the best candidate seen for THIS page only.
		if (bestRef.current.key !== pageUrl) bestRef.current = { key: pageUrl, rank: 0 };
		if (cand.rank <= bestRef.current.rank) return;
		bestRef.current.rank = cand.rank;

		const cur = mediaRef.current;
		// Arm if nothing is armed for this page, or we're upgrading our own earlier
		// client capture. Never clobber a backend result.
		if (!cur || cur.sourceUrl !== pageUrl || cur._source === 'client') {
			if (fallbackTimerRef.current) clearTimeout(fallbackTimerRef.current);
			setAck(false);
			setMedia(mediaFromCapture(cand, pageUrl));
		}
	}, []);

	const autoRescanTimers = useRef([]);
	const clearAutoRescans = useCallback(() => {
		autoRescanTimers.current.forEach(clearTimeout);
		autoRescanTimers.current = [];
	}, []);

	/**
	 * X / Twitter: ask the embed API instead of watching the wire.
	 *
	 * An X status page only ever exposes separate video and audio renditions,
	 * which download successfully and produce a silent or empty file. The
	 * combined mp4 lives in an API response, so this asks for it directly
	 * rather than hoping to catch it in flight. See twitter.js.
	 */
	const tryTwitter = useCallback(async (url) => {
		const id = tweetIdFrom(url);
		if (!id) return;
		const best = await resolveTweetVideo(url);
		if (!best?.url) return;
		// The page may have armed something in the meantime — but only a
		// backend result outranks this, because this IS the combined file.
		if (mediaRef.current && mediaRef.current._source === 'backend') return;
		if (pageUrlRef.current !== url) return; // navigated away

		if (fallbackTimerRef.current) clearTimeout(fallbackTimerRef.current);
		if (!showSheetRef.current) setAck(false);
		setMedia(
			mediaFromCapture(
				{
					kind: 'json',
					rank: 5,
					url: best.url,
					width: best.width,
					height: best.height,
					title: 'Video',
				},
				url,
			),
		);
	}, []);

	const scheduleAutoRescans = useCallback(() => {
		clearAutoRescans();
		autoRescanTimers.current = [1500, 4000, 8000].map((ms) =>
			setTimeout(() => {
				// Nothing to look for any more.
				if (mediaRef.current) return;
				injectRescan();
			}, ms),
		);
	}, [clearAutoRescans, injectRescan]);

	/** Fire one rescan into the page. Silent; the caller decides what to say. */
	const injectRescan = useCallback(() => {
		const web = webRef.current;
		if (!web) return false;
		web.injectJavaScript('window.__vdRescan && window.__vdRescan(); true;');
		return true;
	}, []);

	// ---- navigation --------------------------------------------------------
	const resetForNewPage = useCallback((url) => {
		pageUrlRef.current = url;
		currentUrlRef.current = url;
		bestRef.current = { key: url, rank: 0 };
		sawSignalRef.current = false;
		rescansRef.current = 0;
		seenRef.current = [];
		diagRef.current = null;
		// Pending rescans belong to the page we just left.
		clearAutoRescans();
		probeSeqRef.current += 1;
		if (fallbackTimerRef.current) clearTimeout(fallbackTimerRef.current);
		setMedia(null);
		setProbe(null);
		setShowSheet(false);
		setAck(false);
	}, [clearAutoRescans]);

	const armFallbackTimer = useCallback((url) => {
		if (fallbackTimerRef.current) clearTimeout(fallbackTimerRef.current);
		fallbackTimerRef.current = setTimeout(() => {
			if (!mediaRef.current && !fetchingRef.current) extractRef.current(url);
		}, BACKEND_FALLBACK_MS);
	}, []);

	/**
	 * Tapping Download with nothing armed: look harder at the PAGE.
	 *
	 * This used to call the backend, which is why a client-side downloader was
	 * telling people "Cannot reach the server. Check the address in Settings."
	 * — about a server they do not run, for a page the app can usually read on
	 * its own. The message was both wrong and unactionable.
	 *
	 * A rescan clears the capture script's dedupe map and re-reads the DOM and
	 * every embedded JSON block. That genuinely finds things a first pass
	 * missed: the page hydrates late, or the user has pressed play since, and
	 * on Facebook and X the progressive url only appears once the player has
	 * asked for it.
	 */

	/**
	 * Rescan on a schedule after a page loads, until something arms.
	 *
	 * Facebook only gave up its video when the refresh button was pressed —
	 * meaning the progressive url WAS on the page, just not at the moment the
	 * script last looked. These pages hydrate in stages and the player fetches
	 * its media well after load, so a single pass at load time is a race the
	 * app loses on the slower ones.
	 *
	 * Making the user press refresh to win that race is not a fix; it is the
	 * app asking the user to do its retry for it. So the retries happen here,
	 * spaced to cover a slow hydrate, and they stop the moment anything arms.
	 */

	/**
	 * Close the sheet and go looking again.
	 *
	 * Dismissing used to only hide the sheet, leaving the captured video armed
	 * for the page. On a feed that is wrong: scrolling to the next video posts
	 * candidates at the SAME rank as the one already held, and an equal rank
	 * does not replace — so the button stayed pointed at the first video and
	 * nothing ever refreshed. Closing the sheet is the clearest possible signal
	 * that the user is done with that one.
	 */
	const dismissSheet = useCallback(() => {
		setShowSheet(false);
		setMedia(null);
		setProbe(null);
		setAck(false);
		mediaRef.current = null;
		bestRef.current = { key: pageUrlRef.current, rank: 0 };
		// Start looking for the next one straight away.
		scheduleAutoRescans();
		injectRescan();
	}, [scheduleAutoRescans, injectRescan]);

	const rescanPage = useCallback(() => {
		if (!injectRescan()) return toast('Open a link first.');

		rescansRef.current += 1;
		toast('Scanning this page…');
		// A manual tap on an X status should also retry the embed API — that is
		// the only place its combined file exists.
		tryTwitter(pageUrlRef.current);

		// Two passes before reporting anything. A single pass reports failure
		// while the page is still mid-hydrate, which is how "no video found"
		// ends up on a page that has one.
		setTimeout(() => {
			if (mediaRef.current) return;
			injectRescan();
		}, 1200);

		setTimeout(() => {
			if (mediaRef.current) return;
			toast(
				sawSignalRef.current
					? 'Play the video for a second, then tap again.'
					: 'No video found on this page yet.',
			);
		}, 2600);
	}, [injectRescan, tryTwitter]);

	const openBrowser = useCallback(
		(raw) => {
			const url = normalizeUrl(raw);
			if (!isHttpUrl(url)) return toast('Paste a valid link first.');
			Keyboard.dismiss();
			lastExtractedUrl.current = '';
			resetForNewPage(url);
			setUrlInput(url);
			setClipSuggestion(null);
			setBrowserUrl(url);
		},
		[resetForNewPage],
	);

	const goLanding = () => {
		if (fallbackTimerRef.current) clearTimeout(fallbackTimerRef.current);
		// Leaving the page tears down the session the bridge borrows.
		setBridgeInjector(null);
		setBrowserUrl(null);
		setMedia(null);
		setProbe(null);
		setShowSheet(false);
	};

	const pasteIntoInput = async () => {
		try {
			const text = (await Clipboard.getStringAsync())?.trim();
			if (!text) return toast('Clipboard is empty.');
			setUrlInput(text);
		} catch (e) {
			toast('Could not read clipboard.');
		}
	};

	const onNav = useCallback(
		(nav) => {
			const url = nav?.url;
			if (!url || !url.startsWith('http')) return;
			setUrlInput(url);
			// Remember where we actually are, for when the WebView is remounted.
			currentUrlRef.current = url;
			if (url === pageUrlRef.current) return;

			// Reset on ANY navigation, not just supported links. Otherwise browsing
			// away from a reel leaves the old capture armed and the download button
			// saves the previous page's video.
			resetForNewPage(url);
			if (looksLikeSupportedLink(url)) armFallbackTimer(url);
		},
		[resetForNewPage, armFallbackTimer],
	);

	// NOTE: the landing screen deliberately does NOT call the backend.
	//
	// It used to fire /extract 450ms after a supported link was typed or pasted.
	// That raced the WebView: the backend answered first, armed the sheet as
	// `_source: 'backend'`, and client capture then refused to override it — so
	// every paste-and-go went through the server even when the page could be
	// read locally. Submitting opens the browser; capture handles it from there,
	// and armFallbackTimer covers the pages it genuinely can't read.

	// =====================================================================
	// HAND OFF TO THE DOWNLOAD QUEUE
	// =====================================================================
	const onPick = async (fmt) => {
		if (!ack) return toast('Please confirm you have the right to download.');

		try {
			const perm = await MediaLibrary.requestPermissionsAsync();
			if (perm.status !== 'granted') {
				toast('Allow media access so downloads can be saved.');
				return;
			}
		} catch (e) {
			toast('Could not request media permission.');
			return;
		}

		const cur = mediaRef.current;
		// Prefer the direct CDN url. The backend's proxy url stays available as a
		// fallback, but the engine should never need it.
		const url = fmt.directUrl || fmt.url;
		const baseHeaders =
			fmt.headers && Object.keys(fmt.headers).length
				? { 'User-Agent': MOBILE_UA, ...fmt.headers }
				: cdnHeaders({ pageUrl: cur?.sourceUrl, mediaUrl: url });

		// Swap the page's visible cookies for the WebView's real jar, which
		// includes the HttpOnly session cookies `document.cookie` cannot read.
		// Falls back to what we had if the native module isn't installed yet.
		const headers = await withNativeCookies(baseHeaders, url);

		enqueue({
			url,
			headers,
			title: cur?.title || 'Video',
			thumbnail: cur?.thumbnail || null,
			sourceUrl: cur?.sourceUrl || null,
			format: fmt,
			connections,
		});

		try {
			Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
		} catch (e) {}

		setShowSheet(false);

		/*
			No toast, and no jump to Progress.

			Saving used to close the sheet, flash "Download started" and switch
			tabs. Three things happened at once, and the one that mattered - the
			page you were on - was the one you lost. Getting back meant Browse,
			then finding the page again, for every single save.

			The feedback is already elsewhere and is better: the Progress tab
			carries a live count badge (App.js), and the haptic above fires on
			success. So the save is silent here, you stay exactly where you were,
			and you can keep going. Look at Progress when you want to, not when
			the app decides.
		*/
	};

	// =====================================================================
	// LANDING
	// =====================================================================
	if (!browserUrl) {
		return (
			<ScrollView
				style={styles.container}
				contentContainerStyle={styles.landing}
				keyboardShouldPersistTaps='handled'
				showsVerticalScrollIndicator={false}>
				<Logo source={logo} size={82} />
				<Text style={styles.title}>{APP_NAME}</Text>
				<Text style={styles.subtitle}>
					Paste a link or type a site to preview and save video
				</Text>

				<AddressBar
					value={urlInput}
					onChangeText={setUrlInput}
					onSubmit={() => urlInput && openBrowser(urlInput)}
					onClear={() => setUrlInput('')}
					onPaste={pasteIntoInput}
					leading={
						<MaterialIcons
							name='public'
							size={22}
							color={COLORS.primary}
							style={{ marginLeft: 15 }}
						/>
					}
				/>

				{clipSuggestion && (
					<TouchableOpacity
						activeOpacity={0.9}
						style={styles.clipCard}
						onPress={() => openBrowser(clipSuggestion)}>
						<MaterialIcons name='content-paste-go' size={20} color={COLORS.tertiary} />
						<View style={{ flex: 1, marginHorizontal: 10 }}>
							<Text style={styles.clipTitle}>Open copied link?</Text>
							<Text style={styles.clipUrl} numberOfLines={1}>
								{clipSuggestion.replace(/^https?:\/\//, '')}
							</Text>
						</View>
						<View style={styles.clipOpenBtn}>
							<Text style={styles.clipOpenText}>Open</Text>
						</View>
						<TouchableOpacity
							onPress={() => setClipSuggestion(null)}
							hitSlop={10}
							style={{ marginLeft: 4 }}>
							<MaterialIcons name='close' size={18} color={COLORS.textDim} />
						</TouchableOpacity>
					</TouchableOpacity>
				)}

				{/*
					Hidden in SCREENSHOT_MODE. App Store screenshots count as
					metadata, and every generic saver still on the store keeps
					platform names out of theirs - naming the sites you pull from
					is what turns a neutral browser into a 5.2.3 exhibit. The
					strip stays in the shipped app, where it is a genuine
					shortcut list rather than a marketing claim.
				*/}
				{!SCREENSHOT_MODE && (
				<View style={styles.platformsCard}>
					<Text style={styles.sectionLabel}>Works with</Text>
					<View style={styles.platformRow}>
						{SUPPORTED_PLATFORMS.map((p) => (
							<View key={p} style={styles.platformPill}>
								<Text style={styles.platformText}>{p}</Text>
							</View>
						))}
					</View>
				</View>
				)}

				{/*
				  Below everything the user came here for: the input, the clipboard
				  prompt and the platform list all sit above it, and it scrolls
				  rather than pinning. Nothing to tap near it, so it cannot catch a
				  stray press meant for the address bar.
				*/}
				<View style={styles.homeAd}>
					<NativeAdCard />
				</View>
			</ScrollView>
		);
	}

	// =====================================================================
	// BROWSER
	// =====================================================================
	const formatCount = media?.formats?.length || 0;
	const probeSize = probe?.size ? humanSize(probe.size) : null;

	// The format the CTA will actually download, and a label that says so.
	const activeFormat =
		media?.formats?.[Math.min(pickedFormat, formatCount - 1)] ||
		media?.formats?.[0] ||
		null;
	const activeSize =
		humanSize(activeFormat?.contentLength) ||
		(activeFormat === media?.formats?.[0] && probe?.size
			? humanSize(probe.size)
			: null);
	const isImageFormat = (activeFormat?.mimeType || '').includes('image');
	const ctaLabel = [
		isImageFormat ? 'Save image' : 'Download',
		formatCount > 1 && activeFormat ? qualityLabel(activeFormat) : null,
		activeSize,
	]
		.filter(Boolean)
		.join(' · ');
	const sheetSubText = probeSize
		? probe.acceptsRanges
			? `${probeSize} · parallel download ready`
			: `${probeSize} · ready`
		: media?._source === 'client'
			? 'Direct from source — confirm rights to save'
			: 'Confirm rights, then tap to save';

	return (
		<View style={styles.container}>
			<View style={styles.addressBarContainer}>
				<AddressBar
					value={urlInput}
					onChangeText={setUrlInput}
					onSubmit={() => urlInput && openBrowser(urlInput)}
					onClear={() => setUrlInput('')}
					onPaste={pasteIntoInput}
					leading={
						<TouchableOpacity onPress={goLanding} style={styles.homeBtn}>
							<MaterialIcons name='home' size={22} color={COLORS.primary} />
						</TouchableOpacity>
					}
				/>
			</View>

			{/*
			  Mounted while Browse is showing — AND while any download is running.

			  Unmounting on tab switch is a memory measure: a social video page
			  runs an MSE player that buffers segments, so the WebView holds far
			  more memory than the download itself, and that is the likeliest
			  reason the heap was full when the downloader asked for its next 8 KB.

			  But `activeCount > 0` has to be part of the condition, not just
			  `bridgeBusy`. Starting a download switches you to the Progress tab,
			  which unmounts this immediately — long before the native engines
			  have failed and the bridge is reached. By then `getBridgeInjector()`
			  points at a WebView that no longer exists, so the fallback silently
			  could never run. bridgeBusy is set once the bridge is ALREADY going,
			  which is too late to keep alive the thing it needs.

			  Nothing is lost by unmounting otherwise. The captured media lives in
			  React state, so the download button stays armed; only the page needs
			  reloading if you come back.
			*/}
			{active || bridgeBusy || activeCount > 0 ? (
			<WebView
				ref={webRef}
				// Where we actually are, not where we started. See mountUrl.
				source={{ uri: mountUrl || browserUrl }}
				style={styles.webview}
				userAgent={MOBILE_UA}
				allowsInlineMediaPlayback
				mediaPlaybackRequiresUserAction={false}
				originWhitelist={['*']}
				injectedJavaScriptBeforeContentLoaded={INJECTED_JS}
				injectedJavaScript={INJECTED_JS}
				onMessage={handleWebMessage}
				onShouldStartLoadWithRequest={(req) => req.url.startsWith('http')}
				onNavigationStateChange={onNav}
				setSupportMultipleWindows={false}
				domStorageEnabled
				javaScriptEnabled
				thirdPartyCookiesEnabled
				sharedCookiesEnabled
				onLoadEnd={(e) => {
					const u = e.nativeEvent.url;
					if (e.nativeEvent.loading) return;
					// Only supported post URLs are ever sent to the backend. Arming this
					// for every page would ship the user's whole browsing history —
					// session tokens and tracking ids included — off the device.
					if (u && u !== lastExtractedUrl.current && looksLikeSupportedLink(u)) {
						armFallbackTimer(u);
					}
					// Look again as the page hydrates, rather than making the user
					// press refresh to do it.
					scheduleAutoRescans();
					// X never puts a combined file on the wire; ask for it.
					tryTwitter(u);
				}}
				// Don't let the WebView keep a disk cache of video data around.
				cacheEnabled={false}
				onLoad={() => {
					// Register the injector only once a page is actually loaded —
					// injecting into a blank WebView would silently do nothing.
					setBridgeInjector((js) => webRef.current?.injectJavaScript(js));
				}}
			/>
			) : (
				// Placeholder while the tab is hidden, so layout doesn't jump when
				// the browser comes back.
				<View style={styles.webview} />
			)}

			{/* Download FAB */}
			<TouchableOpacity
				style={styles.fabWrapper}
				activeOpacity={0.85}
				onPress={() => {
					if (media) return setShowSheet(true);
					if (fetching) return toast('Scanning this page…');
					rescanPage();
				}}
				// Long-press: what did this page actually give us?
				//
				// "Doesn't work" covers several different failures that need
				// opposite fixes, and guessing between them has cost more than one
				// rebuild. This says which one it is.
				onLongPress={() => {
					Haptics.selectionAsync().catch(() => {});
					const seen = seenRef.current;
					const d = diagRef.current;

					let verdict;
					if (!d) {
						verdict =
							'SCRIPT DID NOT RUN.\nNo heartbeat from this page — the injection was blocked, usually by a strict Content-Security-Policy. Capture cannot work here.';
					} else if (d.login) {
						verdict = `LOGIN WALL.\n${d.host} is showing a sign-in page, not the post. There is no video on it to capture.`;
					} else if (d.videos === 0 && !d.og) {
						verdict = `NO VIDEO ON THE PAGE.\n${d.host} rendered no <video> element and no og:video.`;
					} else if (d.blobSrc && !seen.length) {
						verdict =
							'MSE PLAYER, NOTHING ON THE WIRE YET.\nPress play for a second, then long-press again.';
					} else if (!seen.length) {
						verdict = `PAGE LOOKS RIGHT, CAPTURED NOTHING.\n${d.videos} video element(s), og:video ${d.og ? 'present' : 'absent'}.`;
					} else {
						verdict = `${seen.length} candidate(s) captured.`;
					}

					const detail = d
						? `\n\nPage: ${d.host} · ${d.videos} video(s) · og:video ${d.og ? 'yes' : 'no'} · blob src ${d.blobSrc ? 'yes' : 'no'} · seen at ${d.when}`
						: '';

					const list = seen.length
						? `\n\n${seen
								.map(
									(s, i) =>
										`${i + 1}. ${s.kind}${s.signal ? ' (signal)' : ''}${s.rejected ? ' — REJECTED' : ''}\n   ${String(s.url || '—').slice(0, 80)}`,
								)
								.join('\n')}`
						: '';

					Alert.alert('Capture diagnostics', verdict + detail + list, [
						{ text: 'Close' },
					]);
				}}>
				<LinearGradient
					colors={
						media ? [COLORS.primaryContainer, COLORS.secondary] : ['#2c2c33', '#3a3a44']
					}
					start={{ x: 0, y: 0 }}
					end={{ x: 1, y: 0 }}
					style={styles.fabGradient}>
					{fetching ? (
						<ActivityIndicator color='#fff' size='small' />
					) : media ? (
						<View style={styles.fabContent}>
							<MaterialIcons name='cloud-download' size={28} color='#fff' />
							<View style={styles.badge}>
								<Text style={styles.badgeText}>{formatCount}</Text>
							</View>
						</View>
					) : (
						<MaterialIcons name='bolt' size={28} color={COLORS.textDim} />
					)}
				</LinearGradient>
			</TouchableOpacity>

			{/* The queue keeps running behind the browser — surface it. */}
			{activeCount > 0 && (
				<TouchableOpacity
					style={styles.activePill}
					activeOpacity={0.85}
					onPress={() => onGoToProgress && onGoToProgress()}>
					<MaterialIcons name='downloading' size={16} color={COLORS.tertiary} />
					<Text style={styles.activePillText}>{activeCount} downloading</Text>
				</TouchableOpacity>
			)}

			{/*
			  Preview sheet.

			  Mounted only when something is actually armed. It used to render
			  unconditionally and rely on being pushed 600px down to stay out of
			  sight — so an empty bordered card was always sitting there, and any
			  time the sheet grew past that hardcoded distance (more content, a
			  denser screen) part of it stayed on screen looking like a download
			  window that opened by itself.

			  The slide distance is now measured from the sheet's real height, and
			  it cannot receive touches while hidden.
			*/}
			{showSheet && !!media && (
			<Animated.View
				style={[styles.sheet, { transform: [{ translateY: slideAnim }] }]}>
				{media && (
					<View>
						<View style={styles.sheetHeader}>
							<Thumb uri={media.thumbnail} style={styles.sheetThumb} iconSize={22} />
							<View style={{ flex: 1, marginLeft: 12 }}>
								<Text style={styles.sheetTitle} numberOfLines={2}>
									{media.title || 'Media ready'}
								</Text>
								<Text style={[styles.sheetSub, !!probeSize && styles.sheetSubReady]}>
									{sheetSubText}
								</Text>
							</View>
							<TouchableOpacity
							onPress={dismissSheet}
								style={styles.closeSheet}>
								<MaterialIcons
									name='keyboard-arrow-down'
									size={30}
									color={COLORS.textMain}
								/>
							</TouchableOpacity>
						</View>

						<TouchableOpacity
							style={styles.ackRow}
							activeOpacity={0.8}
							onPress={() => setAck((v) => !v)}>
							<View style={[styles.checkbox, ack && styles.checkboxOn]}>
								{ack && <MaterialIcons name='check' size={15} color='#fff' />}
							</View>
							<Text style={styles.ackText}>
								I have the right to download this content.
							</Text>
						</TouchableOpacity>

						{/*
						  Quality chips only appear when there is a genuine choice.
						  A lone "720p" chip read as a label rather than a button —
						  people could not tell it was the thing to tap.
						*/}
						{media.formats.length > 1 && (
							<View style={styles.qualityRow}>
								{media.formats.map((f, i) => {
									const on = i === pickedFormat;
									return (
										<TouchableOpacity
											key={f._key}
											activeOpacity={0.85}
											onPress={() => setPickedFormat(i)}
											style={[styles.qualityChip, on && styles.qualityChipOn]}>
											<Text
												style={[styles.qualityText, on && styles.qualityTextOn]}>
												{qualityLabel(f)}
											</Text>
										</TouchableOpacity>
									);
								})}
							</View>
						)}

						{/* The action itself: unmistakably a button, and it says what it
						    does. The arrow nudges once on arrival to draw the eye. */}
						<Animated.View style={{ transform: [{ translateY: nudgeAnim }] }}>
							<TouchableOpacity
								activeOpacity={0.9}
								disabled={!ack}
								onPress={() => onPick(activeFormat)}>
								<LinearGradient
									colors={
										ack
											? [COLORS.primaryContainer, COLORS.secondary]
											: ['#2c2c33', '#3a3a44']
									}
									start={{ x: 0, y: 0 }}
									end={{ x: 1, y: 0 }}
									style={styles.downloadCta}>
									<MaterialIcons
										name={
											(activeFormat?.mimeType || '').includes('image')
												? 'image'
												: 'file-download'
										}
										size={24}
										color={ack ? '#fff' : COLORS.textDim}
									/>
									<Text
										style={[styles.downloadCtaText, !ack && styles.ctaTextDim]}>
										{ctaLabel}
									</Text>
								</LinearGradient>
							</TouchableOpacity>
						</Animated.View>

						{!ack && (
							<Text style={styles.ctaHint}>
								Tick the box above to enable the download
							</Text>
						)}
					</View>
				)}
			</Animated.View>
			)}
		</View>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1, backgroundColor: COLORS.background },
	landing: {
		flexGrow: 1,
		padding: 24,
		justifyContent: 'center',
		alignItems: 'center',
	},
	title: {
		fontSize: 26,
		fontWeight: '900',
		color: COLORS.textMain,
		letterSpacing: 0.5,
		marginTop: 16,
	},
	subtitle: {
		color: COLORS.textDim,
		fontSize: 14,
		marginTop: 6,
		marginBottom: 24,
		textAlign: 'center',
	},
	addressBarContainer: {
		paddingHorizontal: 15,
		paddingTop: 10,
		paddingBottom: 12,
		backgroundColor: COLORS.background,
	},
	addressBar: {
		flexDirection: 'row',
		alignItems: 'center',
		backgroundColor: COLORS.surface,
		borderRadius: 16,
		height: 55,
		borderWidth: 1,
		borderColor: COLORS.border,
		width: '100%',
	},
	addressInput: { flex: 1, color: COLORS.textMain, marginLeft: 12, fontSize: 16 },
	addressActions: { flexDirection: 'row', alignItems: 'center', paddingRight: 8 },
	clearBtn: { padding: 8 },
	goBtn: {
		backgroundColor: COLORS.primaryContainer,
		width: 36,
		height: 36,
		borderRadius: 18,
		justifyContent: 'center',
		alignItems: 'center',
		marginLeft: 4,
	},
	homeBtn: { paddingHorizontal: 14 },
	pasteBtn: {
		flexDirection: 'row',
		alignItems: 'center',
		paddingHorizontal: 14,
		paddingVertical: 8,
		marginRight: 8,
		borderRadius: 12,
		backgroundColor: COLORS.surfaceHighlight,
	},
	pasteText: {
		color: COLORS.primary,
		fontWeight: '700',
		fontSize: 13,
		marginLeft: 5,
	},
	clipCard: {
		flexDirection: 'row',
		alignItems: 'center',
		backgroundColor: COLORS.surface,
		borderRadius: 16,
		padding: 14,
		marginTop: 16,
		width: '100%',
		borderWidth: 1,
		borderColor: COLORS.tertiary,
	},
	clipTitle: { color: COLORS.textMain, fontSize: 13, fontWeight: '700' },
	clipUrl: { color: COLORS.textDim, fontSize: 12, marginTop: 2 },
	clipOpenBtn: {
		backgroundColor: COLORS.tertiary,
		paddingHorizontal: 14,
		paddingVertical: 7,
		borderRadius: 12,
	},
	clipOpenText: { color: '#00201f', fontWeight: '800', fontSize: 13 },
	platformsCard: { width: '100%', marginTop: 26 },
	sectionLabel: {
		color: COLORS.textDim,
		fontSize: 12,
		fontWeight: '800',
		letterSpacing: 0.5,
		textTransform: 'uppercase',
		marginBottom: 10,
	},
	platformRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
	platformPill: {
		backgroundColor: COLORS.surface,
		borderRadius: 20,
		paddingHorizontal: 14,
		paddingVertical: 8,
		borderWidth: 1,
		borderColor: COLORS.border,
	},
	platformText: { color: COLORS.textMain, fontSize: 12, fontWeight: '600' },
	homeAd: { width: '100%', marginTop: 24 },
	webview: { flex: 1, backgroundColor: COLORS.background },
	fabWrapper: {
		position: 'absolute',
		bottom: 25,
		right: 20,
		elevation: 8,
		shadowColor: COLORS.primaryContainer,
		shadowOffset: { width: 0, height: 6 },
		shadowOpacity: 0.5,
		shadowRadius: 12,
	},
	fabGradient: {
		width: 64,
		height: 64,
		borderRadius: 32,
		justifyContent: 'center',
		alignItems: 'center',
		borderWidth: 1,
		borderColor: 'rgba(255,255,255,0.1)',
	},
	fabContent: { position: 'relative' },
	badge: {
		position: 'absolute',
		top: -8,
		right: -10,
		minWidth: 18,
		height: 18,
		paddingHorizontal: 4,
		borderRadius: 9,
		backgroundColor: COLORS.tertiary,
		justifyContent: 'center',
		alignItems: 'center',
		borderWidth: 2,
		borderColor: COLORS.background,
	},
	badgeText: { color: '#000', fontSize: 10, fontWeight: '900' },
	activePill: {
		position: 'absolute',
		bottom: 38,
		left: 20,
		flexDirection: 'row',
		alignItems: 'center',
		backgroundColor: 'rgba(22,22,26,0.95)',
		paddingHorizontal: 12,
		paddingVertical: 8,
		borderRadius: 20,
		borderWidth: 1,
		borderColor: COLORS.tertiary,
	},
	activePillText: {
		color: COLORS.tertiary,
		fontSize: 12,
		fontWeight: '800',
		marginLeft: 6,
	},
	sheet: {
		position: 'absolute',
		bottom: 15,
		left: 15,
		right: 15,
		backgroundColor: 'rgba(22, 22, 26, 0.97)',
		borderRadius: 24,
		padding: 20,
		borderWidth: 1,
		borderColor: COLORS.primary,
		elevation: 20,
		shadowColor: COLORS.primary,
		shadowOffset: { width: 0, height: 10 },
		shadowOpacity: 0.3,
		shadowRadius: 20,
	},
	sheetHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 14 },
	sheetThumb: { width: 56, height: 56, borderRadius: 12, backgroundColor: '#000' },
	sheetTitle: {
		color: COLORS.textMain,
		fontSize: 16,
		fontWeight: '700',
		lineHeight: 22,
	},
	sheetSub: { color: COLORS.textDim, fontSize: 13, marginTop: 4 },
	sheetSubReady: { color: COLORS.success, fontWeight: '700' },
	closeSheet: {
		padding: 4,
		backgroundColor: COLORS.surfaceHighlight,
		borderRadius: 20,
	},
	ackRow: {
		flexDirection: 'row',
		alignItems: 'center',
		backgroundColor: COLORS.background,
		padding: 10,
		borderRadius: 12,
		marginBottom: 14,
		borderWidth: 1,
		borderColor: COLORS.border,
	},
	checkbox: {
		width: 20,
		height: 20,
		borderRadius: 6,
		borderWidth: 2,
		borderColor: COLORS.textDim,
		marginRight: 10,
		justifyContent: 'center',
		alignItems: 'center',
	},
	checkboxOn: {
		backgroundColor: COLORS.primaryContainer,
		borderColor: COLORS.primaryContainer,
	},
	ackText: { flex: 1, color: COLORS.textMain, fontSize: 12 },
	formatBtn: {
		flexDirection: 'row',
		alignItems: 'center',
		backgroundColor: COLORS.textMain,
		paddingHorizontal: 16,
		paddingVertical: 12,
		borderRadius: 14,
		marginRight: 12,
	},
	formatBtnDim: { opacity: 0.45 },
	formatQuality: { color: COLORS.background, fontSize: 15, fontWeight: '800' },
	formatSize: { color: '#555', fontSize: 11, fontWeight: '600', marginTop: 1 },

	qualityRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
	qualityChip: {
		paddingHorizontal: 14,
		paddingVertical: 8,
		borderRadius: 12,
		backgroundColor: COLORS.background,
		borderWidth: 1,
		borderColor: COLORS.border,
	},
	qualityChipOn: {
		backgroundColor: COLORS.surfaceHighlight,
		borderColor: COLORS.primary,
	},
	qualityText: { color: COLORS.textDim, fontSize: 13, fontWeight: '700' },
	qualityTextOn: { color: COLORS.textMain },

	downloadCta: {
		flexDirection: 'row',
		alignItems: 'center',
		justifyContent: 'center',
		height: 54,
		borderRadius: 16,
	},
	downloadCtaText: {
		color: '#fff',
		fontSize: 16,
		fontWeight: '800',
		marginLeft: 10,
		letterSpacing: 0.3,
	},
	ctaTextDim: { color: COLORS.textDim },
	ctaHint: {
		color: COLORS.textDim,
		fontSize: 11,
		textAlign: 'center',
		marginTop: 8,
	},
});
