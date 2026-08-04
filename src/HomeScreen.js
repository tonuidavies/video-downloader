// ==========================================
// Browse: in-app browser with CLIENT-SIDE capture + backend fallback.
//
// CLIENT-SIDE (fast path): injected JS watches the WebView as you view a video —
// it reads og:video / TikTok SIGI_STATE and hooks fetch/XHR for .mp4 — and posts
// the CDN url straight to the app. The download FAB arms instantly, no backend.
//
// BACKEND (fallback): if the injected JS finds nothing within a moment (DASH-only
// pages, blocked, etc.), we call /api/v1/extract as before. Downloads then go
// direct-CDN first, proxy second, with a re-extract retry on expiry.
//
// AD shows AFTER a successful save.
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
	Alert,
	AppState,
	Animated,
	FlatList,
} from 'react-native';
import { WebView } from 'react-native-webview';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import * as MediaLibrary from 'expo-media-library';
import {
	getInfoAsync,
	deleteAsync,
	documentDirectory,
	createDownloadResumable,
} from 'expo-file-system/legacy';
import { MaterialIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';

import { COLORS, APP_NAME, SUPPORTED_PLATFORMS, API_KEY } from './constants';
import {
	buildFormats,
	humanSize,
	extFor,
	qualityLabel,
	safeName,
	normalizeUrl,
	isHttpUrl,
	isYouTube,
	looksLikeSupportedLink,
} from './utils';
import { extractMedia } from './api';
import { useInterstitialGate } from './ads';
import { Logo, Thumb } from './ui';
import { toast } from './toast';

const MOBILE_UA =
	'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0 Mobile Safari/537.36';

const MIN_VALID_BYTES = 10000;

// If injected JS hasn't armed a video this long after a page loads, fall back
// to the backend extractor.
const BACKEND_FALLBACK_MS = 2500;

// Referer the CDN wants for a direct fetch (the app supplies the UA).
const refererFor = (u = '') => {
	const s = u.toLowerCase();
	if (s.includes('instagram.') || s.includes('threads.'))
		return { Referer: 'https://www.instagram.com/' };
	if (s.includes('facebook.') || s.includes('fb.watch'))
		return { Referer: 'https://www.facebook.com/' };
	if (s.includes('tiktok.')) return { Referer: 'https://www.tiktok.com/' };
	if (s.includes('pinterest.') || s.includes('pin.it'))
		return { Referer: 'https://www.pinterest.com/' };
	if (s.includes('reddit.') || s.includes('redd.it'))
		return { Referer: 'https://www.reddit.com/' };
	if (s.includes('twitter.') || s.includes('x.com'))
		return { Referer: 'https://twitter.com/' };
	if (s.includes('vimeo.')) return { Referer: 'https://vimeo.com/' };
	return {};
};

// Un-escape JSON/HTML-escaped URLs captured from the page (e.g. SIGI_STATE).
const cleanUrl = (u = '') =>
	u
		.replace(/\\u002[fF]/g, '/')
		.replace(/\\\//g, '/')
		.replace(/\\u0026/gi, '&')
		.replace(/&amp;/g, '&');

// Only arm from full-file sources (og:video, SIGI playAddr, <video> src).
// Bare network .mp4 hits can be DASH segments, so they don't auto-arm.
const RANK = { og: 3, sigi: 3, video: 2, net: 1 };

// Injected into the WebView before page scripts run. Captures the video URL and
// posts it to the app.
const INJECTED_JS = `
(function(){
  if (window.__vd_hooked) return true;
  window.__vd_hooked = true;
  function post(url, kind){
    if(!url || typeof url !== 'string') return;
    if(url.indexOf('.mp4') === -1) return;
    try{
      var meta = { t:'media', url:url, kind:kind };
      var t = document.querySelector('meta[property="og:title"]');
      var im = document.querySelector('meta[property="og:image"]');
      if(t) meta.title = t.content;
      if(im) meta.thumb = im.content;
      window.ReactNativeWebView.postMessage(JSON.stringify(meta));
    }catch(e){}
  }
  function scan(){
    try{
      var g=function(p){var e=document.querySelector('meta[property="'+p+'"]');return e?e.content:null;};
      var v = g('og:video') || g('og:video:url') || g('og:video:secure_url');
      if(v) post(v,'og');
      var sigi = document.getElementById('SIGI_STATE') || document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__');
      if(sigi){
        var m = (sigi.textContent||'').match(/"playAddr":"([^"]+)"/);
        if(m) post(m[1],'sigi');
      }
      var vids = document.getElementsByTagName('video');
      for(var i=0;i<vids.length;i++){
        var s = vids[i].currentSrc || vids[i].src;
        if(s && s.indexOf('blob:') !== 0) post(s,'video');
      }
    }catch(e){}
  }
  try{
    var of = window.fetch;
    window.fetch = function(){
      try{ var a = arguments[0]; post((a && a.url) ? a.url : a, 'net'); }catch(e){}
      return of.apply(this, arguments);
    };
  }catch(e){}
  try{
    var ox = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function(method, url){
      try{ post(url, 'net'); }catch(e){}
      return ox.apply(this, arguments);
    };
  }catch(e){}
  scan();
  var n = 0;
  var iv = setInterval(function(){ scan(); if(++n > 30) clearInterval(iv); }, 500);
  true;
})();
true;
`;

const dlHeaders = (fmt) => ({
	'User-Agent': MOBILE_UA,
	...(API_KEY ? { 'X-API-Key': API_KEY } : {}),
	...(fmt?.headers || {}),
});

export default function HomeScreen({ apiUrl, logo, onSaved }) {
	const [browserUrl, setBrowserUrl] = useState(null);
	const [urlInput, setUrlInput] = useState('');
	const [clipSuggestion, setClipSuggestion] = useState(null);

	const [fetching, setFetching] = useState(false);
	const [media, setMedia] = useState(null);
	const [showSheet, setShowSheet] = useState(false);
	const [ack, setAck] = useState(false);

	const [downloading, setDownloading] = useState(false);
	const [progress, setProgress] = useState(0);
	const [prefetchStatus, setPrefetchStatus] = useState('idle');

	const lastExtractedUrl = useRef('');
	const lastClip = useRef('');
	const downloadRef = useRef(null);
	const cancelledRef = useRef(false);
	const slideAnim = useRef(new Animated.Value(600)).current;

	const mediaRef = useRef(null);
	const fetchingRef = useRef(false);
	const downloadingRef = useRef(false);
	const navDebounceRef = useRef(null);
	const prefetchRef = useRef(null);

	// client-side capture
	const pageUrlRef = useRef('');
	const capturedBestRef = useRef({ key: '', rank: 0 });
	const fallbackTimerRef = useRef(null);

	const { maybeShowAd } = useInterstitialGate();

	useEffect(() => {
		mediaRef.current = media;
	}, [media]);
	useEffect(() => {
		fetchingRef.current = fetching;
	}, [fetching]);
	useEffect(() => {
		downloadingRef.current = downloading;
	}, [downloading]);

	// ---- clipboard detection ----
	useEffect(() => {
		checkClipboard();
		const sub = AppState.addEventListener('change', (s) => {
			if (s === 'active') checkClipboard();
		});
		return () => sub.remove();
	}, []);

	const checkClipboard = async () => {
		try {
			const text = (await Clipboard.getStringAsync())?.trim();
			if (!text || text === lastClip.current) return;
			if (looksLikeSupportedLink(text) && text !== browserUrl) {
				lastClip.current = text;
				setClipSuggestion(text);
			}
		} catch (e) {}
	};

	useEffect(() => {
		Animated.spring(slideAnim, {
			toValue: showSheet ? 0 : 600,
			friction: 9,
			tension: 55,
			useNativeDriver: true,
		}).start();
	}, [showSheet]);

	// =====================================================================
	// CLIENT-SIDE CAPTURE
	// =====================================================================
	const armClientMedia = useCallback((info, pageUrl) => {
		const url = cleanUrl(info.url);
		const fmt = {
			_key: '0',
			url,
			directUrl: url,
			headers: refererFor(pageUrl),
			mimeType: 'video/mp4',
			quality: 'HD',
			type: 'video',
		};
		setMedia({
			title: info.title || 'Video',
			thumbnail: info.thumb || null,
			formats: [fmt],
			sourceUrl: pageUrl,
			_source: 'client',
		});
	}, []);

	const handleWebMessage = useCallback(
		(event) => {
			let msg;
			try {
				msg = JSON.parse(event.nativeEvent.data);
			} catch (e) {
				return;
			}
			if (!msg || msg.t !== 'media' || !msg.url) return;
			const rank = RANK[msg.kind] || 1;
			if (rank < 2) return; // ignore bare network .mp4 (possible DASH segments)

			const pageUrl = pageUrlRef.current;
			if (!pageUrl) return;

			const cap = capturedBestRef.current;
			if (cap.key !== pageUrl)
				capturedBestRef.current = { key: pageUrl, rank: 0 };
			const c = capturedBestRef.current;
			if (rank <= c.rank) return;
			c.rank = rank;

			const cur = mediaRef.current;
			// arm if nothing armed for this page yet, or we already own it (upgrade)
			if (!cur || cur.sourceUrl !== pageUrl || cur._source === 'client') {
				if (!downloadingRef.current) armClientMedia(msg, pageUrl);
			}
		},
		[armClientMedia],
	);

	// =====================================================================
	// PREFETCH
	// =====================================================================
	const discardPrefetch = useCallback(async () => {
		const p = prefetchRef.current;
		prefetchRef.current = null;
		setPrefetchStatus('idle');
		if (!p || p.consumed) return;
		try {
			if (p.resumable) await p.resumable.pauseAsync();
		} catch (e) {}
		try {
			await p.promise;
		} catch (e) {}
		try {
			await deleteAsync(p.fileUri, { idempotent: true });
		} catch (e) {}
	}, []);

	const startPrefetch = useCallback(
		(fmt) => {
			const chosen = fmt?.directUrl || fmt?.url;
			if (!chosen) return;
			const key = String(fmt._key);
			const cur = prefetchRef.current;
			if (cur && cur.key === key) return;

			discardPrefetch();

			const ext = extFor(fmt);
			const fileUri = `${documentDirectory}pf_${safeName(mediaRef.current?.title)}_${Date.now()}.${ext}`;

			const entry = {
				key,
				url: chosen,
				fileUri,
				resumable: null,
				promise: null,
				done: false,
				failed: false,
				consumed: false,
				progress: 0,
			};

			const resumable = createDownloadResumable(
				chosen,
				fileUri,
				{ headers: dlHeaders({ ...fmt, url: chosen }) },
				(p) => {
					if (p.totalBytesExpectedToWrite > 0) {
						const pct = p.totalBytesWritten / p.totalBytesExpectedToWrite;
						entry.progress = pct;
						if (downloadingRef.current && entry.consumed) setProgress(pct);
					}
				},
			);
			entry.resumable = resumable;
			entry.promise = resumable
				.downloadAsync()
				.then(async (res) => {
					const ok = res?.uri && (await isValidFile(res.uri));
					entry.done = true;
					entry.result = ok ? res : null;
					entry.failed = !ok;
					if (prefetchRef.current === entry)
						setPrefetchStatus(ok ? 'ready' : 'failed');
					return entry.result;
				})
				.catch(() => {
					entry.failed = true;
					if (prefetchRef.current === entry) setPrefetchStatus('failed');
				});

			prefetchRef.current = entry;
			setPrefetchStatus('preparing');
		},
		[discardPrefetch],
	);

	useEffect(() => {
		if (ack && showSheet && media?.formats?.length) {
			startPrefetch(media.formats[0]);
		}
	}, [ack, showSheet, media, startPrefetch]);

	// ---- open / navigate the browser ----
	const resetForNewPage = useCallback(
		(url) => {
			pageUrlRef.current = url;
			capturedBestRef.current = { key: url, rank: 0 };
			if (fallbackTimerRef.current) clearTimeout(fallbackTimerRef.current);
			if (!downloadingRef.current) {
				discardPrefetch();
				setMedia(null);
				setShowSheet(false);
				setAck(false);
			}
		},
		[discardPrefetch],
	);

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
		if (navDebounceRef.current) clearTimeout(navDebounceRef.current);
		if (fallbackTimerRef.current) clearTimeout(fallbackTimerRef.current);
		discardPrefetch();
		setBrowserUrl(null);
		setMedia(null);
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
			// client already armed this page? don't override or waste a call.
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
				discardPrefetch();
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
				// If the client armed this page while we were extracting, keep the
				// client result (it's already there and direct) unless this is manual.
				if (
					!manual &&
					mediaRef.current?._source === 'client' &&
					mediaRef.current?.sourceUrl === targetUrl
				)
					return;
				setAck(false);
				setMedia({ ...raw, formats, sourceUrl: targetUrl, _source: 'backend' });
				if (manual) setShowSheet(true);
				toast(
					`Media ready — ${formats.length} option${formats.length > 1 ? 's' : ''}`,
				);
			} catch (e) {
				if (manual) toast(e.message || 'Could not find media here.');
			} finally {
				setFetching(false);
			}
		},
		[apiUrl, discardPrefetch],
	);

	// Landing: fire backend the moment a valid link is pasted/typed.
	useEffect(() => {
		if (browserUrl) return;
		const link = normalizeUrl(urlInput);
		if (!looksLikeSupportedLink(link)) return;
		if (link === lastExtractedUrl.current) return;
		const t = setTimeout(() => triggerExtraction(link), 450);
		return () => clearTimeout(t);
	}, [urlInput, browserUrl, triggerExtraction]);

	// =====================================================================
	// DOWNLOAD — direct-CDN first, proxy fallback, refresh-and-retry.
	// =====================================================================
	const isValidFile = async (uri) => {
		try {
			const info = await getInfoAsync(uri, { size: true });
			return info.exists && !(info.size != null && info.size < MIN_VALID_BYTES);
		} catch (e) {
			return false;
		}
	};

	const attemptDownload = async (fmtObj) => {
		const ext = extFor(fmtObj);
		const fileUri = `${documentDirectory}${safeName(mediaRef.current?.title)}_${Date.now()}.${ext}`;
		try {
			const existing = await getInfoAsync(fileUri);
			if (existing.exists) await deleteAsync(fileUri, { idempotent: true });

			downloadRef.current = createDownloadResumable(
				fmtObj.url,
				fileUri,
				{ headers: dlHeaders(fmtObj) },
				(p) => {
					if (p.totalBytesExpectedToWrite > 0)
						setProgress(p.totalBytesWritten / p.totalBytesExpectedToWrite);
				},
			);
			const res = await downloadRef.current.downloadAsync();
			if (cancelledRef.current || !res?.uri) return null;
			if (!(await isValidFile(res.uri))) {
				await deleteAsync(res.uri, { idempotent: true });
				return null;
			}
			return res.uri;
		} catch (e) {
			return null;
		}
	};

	const downloadFormat = async (fmt) => {
		if (fmt?.directUrl && !cancelledRef.current) {
			const uri = await attemptDownload({ ...fmt, url: fmt.directUrl });
			if (uri) return uri;
		}
		if (fmt?.url && !cancelledRef.current) {
			const uri = await attemptDownload(fmt);
			if (uri) return uri;
		}
		return null;
	};

	// Re-extract via the backend for a fresh, unexpired format.
	const freshFormat = async (fmt) => {
		const src = mediaRef.current?.sourceUrl;
		if (!src) return null;
		try {
			const raw = await extractMedia(apiUrl, src);
			const formats = buildFormats(raw);
			if (!formats.length) return null;
			const idx = Number(fmt?._key);
			return (!Number.isNaN(idx) && formats[idx]) || formats[0] || null;
		} catch (e) {
			return null;
		}
	};

	const saveToLibrary = async (localUri, isImage) => {
		const info = await getInfoAsync(localUri, { size: true });
		try {
			const asset = await MediaLibrary.createAssetAsync(localUri);
			const album = await MediaLibrary.getAlbumAsync(APP_NAME);
			if (!album) await MediaLibrary.createAlbumAsync(APP_NAME, asset, false);
			else await MediaLibrary.addAssetsToAlbumAsync([asset], album, false);
		} catch (e) {}

		onSaved({
			id: Date.now().toString(),
			title: mediaRef.current?.title || 'Saved media',
			thumbnail: mediaRef.current?.thumbnail || null,
			uri: localUri,
			type: isImage ? 'image' : 'video',
			date: new Date().toLocaleDateString(),
			bytes: info.size || 0,
			size: humanSize(info.size) || '—',
		});
	};

	const onPick = (fmt) => {
		if (downloading) return;
		if (!ack) return toast('Please confirm you have the right to download.');
		runDownload(fmt);
	};

	const runDownload = async (fmt) => {
		try {
			const perm = await MediaLibrary.requestPermissionsAsync();
			if (perm.status !== 'granted') {
				Alert.alert(
					'Permission needed',
					'Allow media access so downloads can be saved to your gallery.',
				);
				return;
			}
		} catch (e) {
			Alert.alert('Permission error', e.message);
			return;
		}

		cancelledRef.current = false;
		setDownloading(true);
		setProgress(0);

		const ext = extFor(fmt);
		const isImage = ext === 'jpg';

		try {
			let localUri = null;

			const pre = prefetchRef.current;
			if (pre && pre.key === String(fmt._key) && !pre.failed) {
				pre.consumed = true;
				downloadRef.current = pre.resumable;
				setProgress(pre.progress || 0);
				const res = await pre.promise;
				if (!cancelledRef.current && res?.uri && (await isValidFile(res.uri))) {
					localUri = res.uri;
				} else {
					try {
						await deleteAsync(pre.fileUri, { idempotent: true });
					} catch (e) {}
				}
				prefetchRef.current = null;
			} else if (pre) {
				discardPrefetch();
			}

			if (!localUri && !cancelledRef.current) {
				setProgress(0);
				localUri = await downloadFormat(fmt);
			}

			if (!localUri && !cancelledRef.current) {
				toast('Link expired — refreshing…');
				setProgress(0);
				const fresh = await freshFormat(fmt);
				if (fresh && !cancelledRef.current) {
					localUri = await downloadFormat(fresh);
				}
			}

			if (cancelledRef.current) return;

			if (!localUri) {
				Alert.alert(
					'Download failed',
					'Could not fetch this video. The link may have expired — reopen the page and try again.',
				);
				return;
			}

			await saveToLibrary(localUri, isImage);
			prefetchRef.current = null;

			try {
				Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
			} catch (e) {}
			toast('Saved to your library');
			setShowSheet(false);
			maybeShowAd();
		} catch (e) {
			if (!cancelledRef.current)
				Alert.alert('Download failed', e.message || 'Unknown error');
		} finally {
			downloadRef.current = null;
			setDownloading(false);
			setProgress(0);
		}
	};

	const cancelDownload = async () => {
		cancelledRef.current = true;
		try {
			if (downloadRef.current) await downloadRef.current.pauseAsync();
		} catch (e) {}
		if (prefetchRef.current) {
			prefetchRef.current.consumed = false;
			discardPrefetch();
		}
		setDownloading(false);
		setProgress(0);
		toast('Download cancelled');
	};

	// ---- WebView navigation ----
	const onNav = useCallback(
		(nav) => {
			const url = nav?.url;
			if (!url || !url.startsWith('http')) return;
			setUrlInput(url);
			if (looksLikeSupportedLink(url) && url !== pageUrlRef.current) {
				resetForNewPage(url);
				// If the injected JS doesn't arm a video shortly, fall back to backend.
				if (fallbackTimerRef.current) clearTimeout(fallbackTimerRef.current);
				fallbackTimerRef.current = setTimeout(() => {
					if (!mediaRef.current && !fetchingRef.current) triggerExtraction(url);
				}, BACKEND_FALLBACK_MS);
			}
		},
		[resetForNewPage, triggerExtraction],
	);

	// ---- shared address bar ----
	const AddressBar = ({ leading }) => (
		<View style={styles.addressBar}>
			{leading}
			<TextInput
				style={styles.addressInput}
				placeholder='Search or paste a link…'
				placeholderTextColor={COLORS.textDim}
				value={urlInput}
				onChangeText={setUrlInput}
				onSubmitEditing={() => urlInput && openBrowser(urlInput)}
				autoCapitalize='none'
				autoCorrect={false}
				returnKeyType='go'
			/>
			{urlInput.length > 0 ? (
				<View style={styles.addressActions}>
					<TouchableOpacity
						onPress={() => setUrlInput('')}
						style={styles.clearBtn}>
						<MaterialIcons
							name='close'
							size={20}
							color={COLORS.textDim}
						/>
					</TouchableOpacity>
					<TouchableOpacity
						onPress={() => openBrowser(urlInput)}
						style={styles.goBtn}>
						<MaterialIcons
							name='arrow-forward'
							size={20}
							color='#fff'
						/>
					</TouchableOpacity>
				</View>
			) : (
				<TouchableOpacity
					onPress={pasteIntoInput}
					style={styles.pasteBtn}>
					<MaterialIcons
						name='content-paste'
						size={18}
						color={COLORS.primary}
					/>
					<Text style={styles.pasteText}>Paste</Text>
				</TouchableOpacity>
			)}
		</View>
	);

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
				<Logo
					source={logo}
					size={82}
				/>
				<Text style={styles.title}>{APP_NAME}</Text>
				<Text style={styles.subtitle}>
					Paste a link or type a site to preview and save video
				</Text>

				<AddressBar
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
						<MaterialIcons
							name='content-paste-go'
							size={20}
							color={COLORS.tertiary}
						/>
						<View style={{ flex: 1, marginHorizontal: 10 }}>
							<Text style={styles.clipTitle}>Open copied link?</Text>
							<Text
								style={styles.clipUrl}
								numberOfLines={1}>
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
							<MaterialIcons
								name='close'
								size={18}
								color={COLORS.textDim}
							/>
						</TouchableOpacity>
					</TouchableOpacity>
				)}

				<View style={styles.platformsCard}>
					<Text style={styles.sectionLabel}>Works with</Text>
					<View style={styles.platformRow}>
						{SUPPORTED_PLATFORMS.map((p) => (
							<View
								key={p}
								style={styles.platformPill}>
								<Text style={styles.platformText}>{p}</Text>
							</View>
						))}
					</View>
				</View>
			</ScrollView>
		);
	}

	// =====================================================================
	// BROWSER
	// =====================================================================
	const formatCount = media?.formats?.length || 0;
	const sheetSubText = downloading
		? 'Saving…'
		: prefetchStatus === 'ready'
			? 'Ready — saves instantly'
			: prefetchStatus === 'preparing'
				? 'Preparing download…'
				: 'Confirm rights, then tap to save';

	return (
		<View style={styles.container}>
			<View style={styles.addressBarContainer}>
				<AddressBar
					leading={
						<TouchableOpacity
							onPress={goLanding}
							style={styles.homeBtn}>
							<MaterialIcons
								name='home'
								size={22}
								color={COLORS.primary}
							/>
						</TouchableOpacity>
					}
				/>
			</View>

			<WebView
				source={{ uri: browserUrl }}
				style={styles.webview}
				userAgent={MOBILE_UA}
				allowsInlineMediaPlayback
				mediaPlaybackRequiresUserAction={false}
				originWhitelist={['*']}
				injectedJavaScriptBeforeContentLoaded={INJECTED_JS}
				onMessage={handleWebMessage}
				onShouldStartLoadWithRequest={(req) => req.url.startsWith('http')}
				onNavigationStateChange={onNav}
				onLoadEnd={(e) => {
					const u = e.nativeEvent.url;
					if (e.nativeEvent.loading) return;
					// safety net: if nothing armed shortly after load, hit the backend
					if (fallbackTimerRef.current) clearTimeout(fallbackTimerRef.current);
					fallbackTimerRef.current = setTimeout(() => {
						if (
							!mediaRef.current &&
							!fetchingRef.current &&
							u &&
							u !== lastExtractedUrl.current
						) {
							triggerExtraction(u);
						}
					}, BACKEND_FALLBACK_MS);
				}}
			/>

			{/* Download FAB */}
			<TouchableOpacity
				style={styles.fabWrapper}
				activeOpacity={0.85}
				onPress={() => {
					if (media) setShowSheet(true);
					else if (fetching) toast('Scanning this page…');
					else triggerExtraction(urlInput || browserUrl, { manual: true });
				}}>
				<LinearGradient
					colors={
						media
							? [COLORS.primaryContainer, COLORS.secondary]
							: ['#2c2c33', '#3a3a44']
					}
					start={{ x: 0, y: 0 }}
					end={{ x: 1, y: 0 }}
					style={styles.fabGradient}>
					{fetching ? (
						<ActivityIndicator
							color='#fff'
							size='small'
						/>
					) : media ? (
						<View style={styles.fabContent}>
							<MaterialIcons
								name='cloud-download'
								size={28}
								color='#fff'
							/>
							<View style={styles.badge}>
								<Text style={styles.badgeText}>{formatCount}</Text>
							</View>
						</View>
					) : (
						<MaterialIcons
							name='bolt'
							size={28}
							color={COLORS.textDim}
						/>
					)}
				</LinearGradient>
			</TouchableOpacity>

			{/* Preview / download sheet */}
			<Animated.View
				style={[styles.sheet, { transform: [{ translateY: slideAnim }] }]}>
				{media && (
					<View>
						<View style={styles.sheetHeader}>
							<Thumb
								uri={media.thumbnail}
								style={styles.sheetThumb}
								iconSize={22}
							/>
							<View style={{ flex: 1, marginLeft: 12 }}>
								<Text
									style={styles.sheetTitle}
									numberOfLines={2}>
									{media.title || 'Media ready'}
								</Text>
								<Text
									style={[
										styles.sheetSub,
										prefetchStatus === 'ready' &&
											!downloading &&
											styles.sheetSubReady,
									]}>
									{sheetSubText}
								</Text>
							</View>
							<TouchableOpacity
								onPress={() => setShowSheet(false)}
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
								{ack && (
									<MaterialIcons
										name='check'
										size={15}
										color='#fff'
									/>
								)}
							</View>
							<Text style={styles.ackText}>
								I have the right to download this content.
							</Text>
						</TouchableOpacity>

						{downloading ? (
							<View style={styles.progressWrap}>
								<View style={styles.progressBar}>
									<View
										style={[
											styles.progressFill,
											{ width: `${progress * 100}%` },
										]}
									/>
								</View>
								<View style={styles.progressRow}>
									<Text style={styles.progressLabel}>Downloading…</Text>
									<View style={{ flexDirection: 'row', alignItems: 'center' }}>
										<Text style={styles.progressPct}>
											{Math.round(progress * 100)}%
										</Text>
										<TouchableOpacity
											onPress={cancelDownload}
											style={styles.cancelBtn}>
											<Text style={styles.cancelText}>Cancel</Text>
										</TouchableOpacity>
									</View>
								</View>
							</View>
						) : (
							<FlatList
								data={media.formats}
								keyExtractor={(f) => f._key}
								horizontal
								showsHorizontalScrollIndicator={false}
								contentContainerStyle={{ paddingVertical: 2 }}
								renderItem={({ item, index }) => (
									<TouchableOpacity
										style={[styles.formatBtn, !ack && styles.formatBtnDim]}
										activeOpacity={0.85}
										onPress={() => onPick(item)}>
										<MaterialIcons
											name={
												(item.mimeType || '').includes('image')
													? 'image'
													: 'file-download'
											}
											size={22}
											color={COLORS.background}
										/>
										<View style={{ marginLeft: 8 }}>
											<Text style={styles.formatQuality}>
												{qualityLabel(item)}
												{index === 0 && prefetchStatus === 'ready' ? ' ⚡' : ''}
											</Text>
											{humanSize(item.contentLength) && (
												<Text style={styles.formatSize}>
													{humanSize(item.contentLength)}
												</Text>
											)}
										</View>
									</TouchableOpacity>
								)}
							/>
						)}
					</View>
				)}
			</Animated.View>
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
	addressInput: {
		flex: 1,
		color: COLORS.textMain,
		marginLeft: 12,
		fontSize: 16,
	},
	addressActions: {
		flexDirection: 'row',
		alignItems: 'center',
		paddingRight: 8,
	},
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
	sheetThumb: {
		width: 56,
		height: 56,
		borderRadius: 12,
		backgroundColor: '#000',
	},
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
	progressWrap: { marginTop: 2 },
	progressBar: {
		height: 8,
		backgroundColor: COLORS.surfaceHighlight,
		borderRadius: 4,
		overflow: 'hidden',
	},
	progressFill: {
		height: '100%',
		backgroundColor: COLORS.tertiary,
		borderRadius: 4,
	},
	progressRow: {
		flexDirection: 'row',
		justifyContent: 'space-between',
		alignItems: 'center',
		marginTop: 10,
	},
	progressLabel: { color: COLORS.textMain, fontSize: 13, fontWeight: '600' },
	progressPct: { color: COLORS.tertiary, fontSize: 14, fontWeight: '800' },
	cancelBtn: {
		marginLeft: 14,
		paddingHorizontal: 12,
		paddingVertical: 5,
		borderRadius: 10,
		backgroundColor: 'rgba(255,90,118,0.15)',
	},
	cancelText: { color: COLORS.danger, fontSize: 12, fontWeight: '800' },
});
