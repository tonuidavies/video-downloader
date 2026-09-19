#!/usr/bin/env node
// ==========================================
// Mutation check — does the suite still have teeth?
//
// A green test run only means something if the tests would go red when the code
// breaks. This reintroduces each bug the suite was written to catch, one at a
// time, and fails if the suite stays green.
//
// Run it after changing tests, or whenever a passing suite starts feeling too
// comfortable:
//
//     node tests/tools/mutation-check.js
//
// Every mutation is applied to a real source file and reverted in a finally
// block. If the process is killed mid-run, `git checkout src/` restores it.
// ==========================================
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const src = (f) => path.join(ROOT, 'src', f);

/**
 * @typedef {object} Mutation
 * @property {string} name    what bug this recreates
 * @property {string} file    absolute path
 * @property {string} find    exact substring to replace
 * @property {string} replace the broken version
 * @property {string} tests   test file that must go red
 */

/** @type {Mutation[]} */
const MUTATIONS = [
	{
		name: 'merge no longer trims a part that grew after cancel',
		why: 'duplicated bytes on pause/resume — the file plays halfway then breaks',
		file: src('downloader.js'),
		find: 'if (onDisk > part.length) {',
		replace: 'if (false) {',
		tests: 'tests/engine.test.js',
	},
	{
		name: 'a ranged chunk accepts a 200 response',
		why: 'each chunk holds a full copy; the merge silently drops the rest',
		file: src('downloader.js'),
		find: '\t\t\t\t\tif (status !== 206) {',
		replace: '\t\t\t\t\tif (false) {',
		tests: 'tests/engine.test.js',
	},
	{
		name: 'Content-Range is no longer validated',
		why: 'a CDN that shifts the window misassembles the file',
		file: src('downloader.js'),
		find: 'if (actualStart != null && actualStart !== expectedStart) {',
		replace: 'if (false) {',
		tests: 'tests/engine.test.js',
	},
	{
		name: 'the assembled-size guard is removed',
		why: 'corrupt files reach the gallery instead of erroring',
		file: src('downloader.js'),
		find: 'if (state.total > 0 && size !== state.total) {',
		replace: 'if (false) {',
		tests: 'tests/engine.test.js',
	},
	{
		name: 'stripByteRange goes back to regex-and-patch',
		why: 'leaves a dangling `?&`, which some CDNs reject',
		file: src('capture.js'),
		find: '\tconst kept = query.split(\'&\').filter((p) => p && !/^byte(start|end)=/i.test(p));\n\treturn kept.length ? `${base}?${kept.join(\'&\')}${hash}` : `${base}${hash}`;',
		replace:
			'\treturn String(u)\n\t\t.replace(/([?&])byte(start|end)=\\d+/gi, \'$1\')\n\t\t.replace(/[?&]+$/, \'\')\n\t\t.replace(/\\?&/, \'?\')\n\t\t.replace(/&&+/g, \'&\');',
		tests: 'tests/capture.test.js',
	},
	{
		name: 'cookies are forwarded on a host-substring match',
		why: 'sends instagram.com session cookies to fbcdn.net',
		file: src('capture.js'),
		find: '\tconst pageDomain = registrableDomain(pageUrl);\n\tif (cookie && pageDomain && pageDomain === registrableDomain(mediaUrl)) {',
		replace:
			'\tif (cookie && /reddit|facebook|fbcdn|vimeo|instagram/i.test(String(mediaUrl))) {',
		tests: 'tests/capture.test.js',
	},
	{
		name: 'the backend API key is added to CDN headers',
		why: 'leaks a shared secret to Instagram and TikTok',
		file: src('capture.js'),
		find: "\t\t'Accept-Language': 'en-US,en;q=0.9',\n\t};",
		replace:
			"\t\t'Accept-Language': 'en-US,en;q=0.9',\n\t\t'X-API-Key': require('./constants').API_KEY,\n\t};",
		tests: 'tests/capture.test.js tests/structure.test.js',
	},
	{
		name: 'the injected script has a syntax error',
		why: 'all client capture silently stops; everything falls back to the backend',
		file: src('capture.js'),
		find: "  function meta(p){",
		replace: "  function meta(p){ (((",
		tests: 'tests/injected.test.js',
	},
	{
		name: 'the browser arms the backend on every page load',
		why: "ships the user's whole browsing history to the server",
		file: src('HomeScreen.js'),
		find: 'if (u && u !== lastExtractedUrl.current && looksLikeSupportedLink(u)) {',
		replace: 'if (u && u !== lastExtractedUrl.current) {',
		tests: 'tests/structure.test.js',
	},
	{
		name: 'segments are appended as they land, not by index',
		why: 'a worker pool finishes out of order; the file looks right and is unplayable',
		file: src('downloader.js'),
		find: '\t\tfor (let i = 0; i < total; i += 1) {\n\t\t\tconst part = parts[i];',
		replace:
			'\t\tfor (const part of parts.filter(Boolean).slice().reverse()) {\n\t\t\tif (!part) continue;',
		tests: 'tests/segments.test.js',
	},
	{
		name: 'DASH with separate audio is accepted',
		why: 'concatenating video-only segments saves a silent video, silently',
		file: src('manifest.js'),
		find: '\tif (videoSets.length && audioSets.length) {',
		replace: '\tif (false) {',
		tests: 'tests/manifest.test.js',
	},
	{
		name: 'the HLS init segment is dropped',
		why: 'an fMP4 stream is undecodable without it, but still assembles',
		file: src('manifest.js'),
		find: '\t\turls: initUrl ? [initUrl, ...segments] : segments,\n\t\tcount: segments.length,\n\t\theight,\n\t\tkind: \'hls\',',
		replace: '\t\turls: segments,\n\t\tcount: segments.length,\n\t\theight,\n\t\tkind: \'hls\',',
		tests: 'tests/manifest.test.js',
	},
	{
		name: 'native ads request before the SDK is ready',
		why: 'the request fails silently and the card renders nothing — the Progress ad vanishes',
		file: src('NativeAdCard.js'),
		find: '\t\tadsReady()\n\t\t\t.then(() => NativeAd.createForAdRequest(NATIVE_AD_UNIT_ID, adRequestOptions()))',
		replace:
			'\t\tNativeAd.createForAdRequest(NATIVE_AD_UNIT_ID, adRequestOptions())',
		tests: 'tests/uiAndAds.test.js',
	},
	{
		name: 'a failed SDK init leaves the gate unresolved',
		why: 'every ad component waits forever on a promise that never settles',
		file: src('consent.js'),
		find: '\t} finally {\n\t\tresolveReady();\n\t}',
		replace: '\t}',
		tests: 'tests/uiAndAds.test.js',
	},
	{
		name: 'X falls back to whatever is on the wire',
		why: 'those are separate video and audio tracks — a silent or 1 KB download that reports success',
		file: src('HomeScreen.js'),
		find: '\t\t\t\t\ttryTwitter(u);',
		replace: '',
		tests: 'tests/structure.test.js',
	},
	{
		name: 'X picks the m3u8 rendition',
		why: 'the HLS master leads straight back to separate tracks',
		file: src('twitter.js'),
		find: "\t\tif (v && v.url && /mp4/i.test(v.content_type || v.type || '')) variants.push(v);",
		replace: '\t\tif (v && v.url) variants.push(v);',
		tests: 'tests/twitter.test.js',
	},
	{
		name: 'X stops preferring the highest quality',
		why: 'the 360p rendition is offered when a 1080p one exists',
		file: src('twitter.js'),
		find: '\tscored.sort((a, b) => b.score - a.score);',
		replace: '\tscored.sort((a, b) => a.score - b.score);',
		tests: 'tests/twitter.test.js',
	},
	{
		name: 'closing the sheet leaves the old video armed',
		why: 'the next video in a feed can never arm — nothing refreshes',
		file: src('HomeScreen.js'),
		find: '\t\tsetShowSheet(false);\n\t\tsetMedia(null);\n\t\tsetProbe(null);\n\t\tsetAck(false);',
		replace: '\t\tsetShowSheet(false);',
		tests: 'tests/structure.test.js',
	},
	{
		name: 'the Finished footer ad is removed',
		why: 'a library of six or fewer videos shows no ad at all',
		file: src('LibraryScreen.js'),
		find: '\t\t\t\t\t\t\t<NativeAdCard />\n\t\t\t\t\t\t\t<Text style={styles.hint}>',
		replace: '\t\t\t\t\t\t\t<Text style={styles.hint}>',
		tests: 'tests/ads.test.js',
	},
	{
		name: 'the diagnostic heartbeat is removed',
		why: '"nothing captured" goes back to meaning three different things at once',
		file: src('capture.js'),
		find: "  diag('load');",
		replace: '',
		tests: 'tests/injected.test.js',
	},
	{
		name: 'rejected candidates are hidden from the readout',
		why: '"the page sent nothing" and "we threw it all away" look identical again',
		file: src('HomeScreen.js'),
		find: '\t\t\tseenRef.current = [\n\t\t\t\t{ kind, rank: 0, rejected: true, url: null },',
		replace: '\t\t\tseenRef.current = [\n\t\t\t\t...[],',
		tests: 'tests/structure.test.js',
	},
	{
		name: 'the app stops retrying the scan on its own',
		why: 'the user has to press refresh to win the hydration race — Facebook fails at first look',
		file: src('HomeScreen.js'),
		find: '\t\t\t\t\tscheduleAutoRescans();',
		replace: '',
		tests: 'tests/structure.test.js',
	},
	{
		name: 'a manual rescan reports failure after one pass',
		why: '"no video found" lands on a page that is still hydrating',
		file: src('HomeScreen.js'),
		find: '\t\t\tif (mediaRef.current) return;\n\t\t\tinjectRescan();\n\t\t}, 1200);',
		replace: '\t\t}, 1200);',
		tests: 'tests/structure.test.js',
	},
	{
		name: 'the download button calls the backend again',
		why: 'a client-side downloader blames a server the user does not run',
		file: src('HomeScreen.js'),
		find: '\t\t\t\t\trescanPage();',
		replace:
			"\t\t\t\t\ttriggerExtraction(urlInput || browserUrl, { manual: true });",
		tests: 'tests/structure.test.js',
	},
	{
		name: 'the rescan hook is removed from the page script',
		why: 'the download button has nothing to call, so a retry does nothing',
		file: src('capture.js'),
		find: '  window.__vdRescan = function(){',
		replace: '  window.__vdRescanDisabled = function(){',
		tests: 'tests/structure.test.js',
	},
	{
		name: "X's variants array is no longer read",
		why: 'the only muxed file on the page is never found; the wire has per-track only',
		file: src('capture.js'),
		find: '        var vre = /"variants"\\\\s*:\\\\s*(\\\\[[^\\\\]]*\\\\])/g;',
		replace: '        var vre = /"__never__"/g;',
		tests: 'tests/injected.test.js',
	},
	{
		name: "Facebook's progressive url keys are dropped",
		why: 'only per-track DASH urls remain, so the download has no audio',
		file: src('capture.js'),
		find: "                  'browser_native_sd_url','playable_url','playable_url_quality_hd',",
		replace: "                  'browser_native_sd_url',",
		tests: 'tests/injected.test.js',
	},
	{
		name: 'audio-only tracks are allowed to arm',
		why: 'downloads cleanly and saves a silent video, with no error anywhere',
		file: src('capture.js'),
		find: '\tif (AUDIO_ONLY.test(url)) return null;',
		replace: '',
		tests: 'tests/injected.test.js',
	},
	{
		name: 'the preview sheet is mounted while closed',
		why: 'hiding goes back to depending on an offset being big enough',
		file: src('HomeScreen.js'),
		find: '\t\t\t{showSheet && !!media && (',
		replace: '\t\t\t{!!media && (',
		tests: 'tests/uiAndAds.test.js',
	},
	{
		name: 'the WebView unmounts as soon as a download starts',
		why: 'the bridge fallback can never run — the injector points at a dead WebView',
		file: src('HomeScreen.js'),
		find: '\t\t\t{active || bridgeBusy || activeCount > 0 ? (',
		replace: '\t\t\t{active || bridgeBusy ? (',
		tests: 'tests/uiAndAds.test.js',
	},
	{
		name: 'the in-page bridge is switched off again',
		why: 'loses the only fetch that carries the page\'s own session and origin',
		file: src('constants.js'),
		find: 'export const ENABLE_WEBVIEW_BRIDGE = true;',
		replace: 'export const ENABLE_WEBVIEW_BRIDGE = false;',
		tests: 'tests/uiAndAds.test.js',
	},
	{
		name: 'the browser reloads the url you opened, not the one you are on',
		why: 'every tab switch drops you back at the first page — Facebook always lands in the same place',
		file: src('HomeScreen.js'),
		find: '\t\t\t\tsource={{ uri: mountUrl || browserUrl }}',
		replace: '\t\t\t\tsource={{ uri: browserUrl }}',
		tests: 'tests/uiAndAds.test.js',
	},
	{
		name: 'the live browser url is no longer tracked',
		why: 'the restore has nothing to restore to, so it falls back to the opened url',
		file: src('HomeScreen.js'),
		find: '\t\t\tcurrentUrlRef.current = url;\n\t\t\tif (url === pageUrlRef.current) return;',
		replace: '\t\t\tif (url === pageUrlRef.current) return;',
		tests: 'tests/uiAndAds.test.js',
	},
	{
		name: 'the preview sheet hides by a fixed distance again',
		why: 'a taller sheet peeks above the bottom edge — a download window that opens itself',
		file: src('HomeScreen.js'),
		find: '\t\t\ttoValue: showSheet ? 0 : sheetH.current + 40,',
		replace: '\t\t\ttoValue: showSheet ? 0 : 600,',
		tests: 'tests/uiAndAds.test.js',
	},
	{
		name: 'the preview sheet is always mounted',
		why: 'an empty bordered card sits in the layout whether or not anything is armed',
		file: src('HomeScreen.js'),
		find: '\t\t\t{!!media && (\n\t\t\t<Animated.View',
		replace: '\t\t\t{true && (\n\t\t\t<Animated.View',
		tests: 'tests/uiAndAds.test.js',
	},
	{
		name: 'the privacy options row disappears',
		why: 'GDPR requires a way to withdraw consent; without the row it is unreachable',
		file: src('SettingsSheet.js'),
		find: '\t\t\t\t\t{privacyRequired && (',
		replace: '\t\t\t\t\t{false && (',
		tests: 'tests/uiAndAds.test.js',
	},
	{
		name: 'ATT is put back into the consent flow',
		why: 'an ATT call with no Info.plist key is an NSInvalidArgumentException at launch, and with one it is a 2.1 rejection unless a prompt actually appears',
		file: src('consent.js'),
		find: '\t\t// NO App Tracking Transparency, deliberately. See the header note.',
		replace: '\t\tconst { status } = await Tracking.requestTrackingPermissionsAsync();',
		tests: 'tests/uiAndAds.test.js',
	},
	{
		name: 'the large native ad drops its Ad badge',
		why: 'AdMob policy requires every format to be identifiable as an ad',
		file: src('NativeAdCard.js'),
		find: "\t\t\t\t\t\t<View style={styles.adBadge}>\n\t\t\t\t\t\t\t<Text style={styles.adBadgeText}>Ad</Text>\n\t\t\t\t\t\t</View>\n\t\t\t\t\t\t{!!ad.advertiser && (",
		replace: '\t\t\t\t\t\t{!!ad.advertiser && (',
		tests: 'tests/uiAndAds.test.js',
	},
	{
		name: 'ads go back to non-personalised for everyone',
		why: 'gives up the personalised premium worldwide, including where no consent is required',
		file: src('consent.js'),
		find: '\trequestNonPersonalizedAdsOnly: !personalized,',
		replace: '\trequestNonPersonalizedAdsOnly: true,',
		tests: 'tests/uiAndAds.test.js',
	},
	{
		name: 'the rewarded offer loses its cooldown',
		why: 'a rewarded ad shown constantly stops being opt-in and starts being nagging',
		file: src('rewarded.js'),
		find: '\tif (now - lastOfferedAt < REWARD_COOLDOWN_MS) return false;',
		replace: '',
		tests: 'tests/uiAndAds.test.js',
	},
	{
		name: 'the player pins its top bar to a magic number',
		why: 'the close button lands under the Dynamic Island',
		file: src('PlayerModal.js'),
		find: '\t\t\t<View style={[styles.topBar, { top: insets.top + 12 }]}>',
		replace: '\t\t\t<View style={[styles.topBar, { top: 40 }]}>',
		tests: 'tests/uiAndAds.test.js',
	},
	{
		name: 'thumbnails trust the expiring remote url first',
		why: 'tiles go blank after a few days, and TikTok never had one at all',
		file: src('thumbnails.js'),
		find: '\treturn item?.localThumb || item?.thumbnail || null;',
		replace: '\treturn item?.thumbnail || item?.localThumb || null;',
		tests: 'tests/library.test.js',
	},
	{
		name: 'a missing file is reported as available',
		why: 'the tile looks fine and opens on black',
		file: src('availability.js'),
		find: '\t\t\treturn { ...item, available: local || asset };',
		replace: '\t\t\treturn { ...item, available: true };',
		tests: 'tests/library.test.js',
	},
	{
		name: 'the grid forgets a column gap',
		why: 'the row overflows and the last tile is clipped',
		file: src('constants.js'),
		find: '\t(SCREEN_W - H_PAD * 2 - GRID_GAP * (LIBRARY_COLUMNS - 1)) / LIBRARY_COLUMNS;',
		replace: '\t(SCREEN_W - H_PAD * 2 - GRID_GAP) / LIBRARY_COLUMNS;',
		tests: 'tests/library.test.js',
	},
	{
		name: 'a placeholder ad unit id ships',
		why: 'never fills — silent revenue loss, discovered weeks later',
		file: src('constants.js'),
		find: "\t\tbanner: 'ca-app-pub-5117316644857484/3094775036',",
		replace: "\t\tbanner: 'ca-app-pub-5117316644857484/1234567890',",
		tests: 'tests/ads.test.js',
	},
	{
		name: 'segment streaming is switched on',
		why: 'unproven on-device assembly replaces a backend that works — it broke Threads',
		file: src('constants.js'),
		find: 'export const ENABLE_SEGMENT_STREAMS = false;',
		replace: 'export const ENABLE_SEGMENT_STREAMS = true;',
		tests: 'tests/capture.test.js',
	},
	{
		name: 'inline ads stop holding back during a transfer',
		why: 'puts an ad between rows, beside the progress bar the user is watching',
		file: src('ProgressScreen.js'),
		find: '\t\t!(SUPPRESS_ADS_WHILE_DOWNLOADING && transferring) &&',
		replace: '',
		tests: 'tests/ads.test.js',
	},
	{
		name: 'the persistent ad slot is removed',
		why: 'Progress carries no ad at all unless the list is long enough',
		file: src('ProgressScreen.js'),
		find: '\t\t\t<View style={styles.footerAd}>',
		replace: '\t\t\t<View style={styles.hidden}>',
		tests: 'tests/ads.test.js',
	},
	{
		name: 'the ad slot moves back inside the list',
		why: 'starting a download unmounts it, destroying a loaded ad each time',
		file: src('ProgressScreen.js'),
		find: '\t\t\t\t\t\tcontentContainerStyle={{ paddingBottom: 12 }}',
		replace:
			'\t\t\t\t\t\tcontentContainerStyle={{ paddingBottom: 12 }}\n' +
			"\t\t\t\t\t\tListFooterComponent={<NativeAdCard variant='large' />}",
		tests: 'tests/ads.test.js',
	},
	{
		name: 'a failed ad request is never retried',
		why: 'one no-fill leaves the permanent slot blank for the whole session',
		file: src('NativeAdCard.js'),
		find: '\t\t\t\t\ttimer = setTimeout(() => request(attempt + 1), delay);',
		replace: '',
		tests: 'tests/ads.test.js',
	},
	{
		name: 'the native ad requests on every render',
		why: 'burns impressions and looks like invalid traffic to AdMob',
		file: src('NativeAdCard.js'),
		find: '\t}, [enabled]);',
		replace: '\t});',
		tests: 'tests/ads.test.js',
	},
	{
		name: 'the album move comes back',
		why: 'prompts "allow to modify this video?" on every download, and the move invalidates the uri the player needs',
		file: src('downloads.js'),
		find: '\t\t\treturn asset?.uri || localUri;',
		replace:
			'\t\t\tconst album = await MediaLibrary.getAlbumAsync(APP_NAME);\n\t\t\tif (!album) await MediaLibrary.createAlbumAsync(APP_NAME, asset, false);\n\t\t\treturn asset?.uri || localUri;',
		tests: 'tests/gallery.test.js',
	},
	{
		name: 'the player only reads the gallery uri',
		why: 'a relocated asset gives a black screen with no explanation',
		file: src('PlayerModal.js'),
		find: '\t\t() => [item.localPath, item.uri].filter(Boolean),',
		replace: '\t\t() => [item.uri].filter(Boolean),',
		tests: 'tests/gallery.test.js',
	},
	{
		name: 'the bridge writes chunks out of order',
		why: 'produces a file of the right size that will not play',
		file: src('bridgeDownloader.js'),
		find: '\t\t\tif (msg.seq !== state.nextSeq) {',
		replace: '\t\t\tif (false) {',
		tests: 'tests/bridge.test.js',
	},
	{
		name: 'the in-page fetch drops credentials',
		why: 'loses the HttpOnly session cookies that are the whole point',
		file: src('webviewBridge.js'),
		find: "credentials: 'include', cache: 'no-store'",
		replace: "cache: 'no-store'",
		tests: 'tests/bridge.test.js',
	},
	{
		name: 'the bridge size cap is removed',
		why: 'a large video is base64-buffered in the WebView heap',
		file: src('webviewBridge.js'),
		find: 'export const BRIDGE_MAX_BYTES = 60 * 1024 * 1024;',
		replace: 'export const BRIDGE_MAX_BYTES = Number.MAX_SAFE_INTEGER;',
		tests: 'tests/bridge.test.js',
	},
	{
		name: 'no fallback to the second HTTP client',
		why: 'TikTok returns ~500 bytes to expo but the real video to blob-util',
		file: src('downloads.js'),
		find: '\t\t\tif (plausibleResult(result, probe)) {',
		replace: '\t\t\tif (true) {',
		tests: 'tests/engineFallback.test.js',
	},
	{
		name: 'a cancelled download falls through to the next client',
		why: 're-downloads the file the user just stopped',
		file: src('downloads.js'),
		find: "\t\t\tif (/cancel/i.test(e?.message || '')) throw e;\n\t\t\tlastError = e;",
		replace: '\t\t\tlastError = e;',
		tests: 'tests/engineFallback.test.js',
	},
	{
		name: 'TikTok requests stop being ranged',
		why: "TikTok's CDN returns a near-empty body for an unranged GET",
		file: src('capture.js'),
		find: "\tif (TIKTOK_MEDIA.test(String(mediaUrl || ''))) {\n\t\th.Range = 'bytes=0-';\n\t}",
		replace: '',
		tests: 'tests/capture.test.js',
	},
	{
		name: 'the destination is not cleared before downloading',
		why: 'expo appends to an existing file — a stale partial doubles the video',
		file: src('simpleDownloader.js'),
		find: '\t\t\tif (existing.exists) await deleteAsync(fileUri, { idempotent: true });',
		replace: '\t\t\tif (false) await deleteAsync(fileUri, { idempotent: true });',
		tests: 'tests/simpleDownloader.test.js',
	},
	{
		name: 'a truncated download is accepted',
		why: 'saves a video that plays halfway and stops',
		file: src('simpleDownloader.js'),
		find: '\t\tif (state.total > 0 && size < state.total * 0.98) {',
		replace: '\t\tif (false) {',
		tests: 'tests/simpleDownloader.test.js',
	},
	{
		name: 'the global request-concurrency cap is removed',
		why: '8 open HTTP/2 streams x a 16 MB window each -> OutOfMemoryError',
		file: src('downloader.js'),
		find: 'const MAX_CONCURRENT_REQUESTS = 3;',
		replace: 'const MAX_CONCURRENT_REQUESTS = 99;',
		tests: 'tests/engine.test.js',
	},
	{
		name: 'the probe fetches without a path again',
		why: 'RNBU buffers the whole body in memory -> OutOfMemoryError on a large video',
		file: src('downloader.js'),
		find: '\tconst task = ReactNativeBlobUtil.config({\n\t\tpath,\n\t\toverwrite: true,',
		replace: '\tconst task = ReactNativeBlobUtil.config({\n\t\toverwrite: true,',
		tests: 'tests/structure.test.js',
	},
	{
		name: 'a failed attempt discards its partial bytes',
		why: 'every retry restarts from zero, so a truncating CDN is fatal',
		file: src('downloader.js'),
		find: '\t\t\t\tconst salvaged = await salvagePartial(c, attemptPath);',
		replace: '\t\t\t\tconst salvaged = 0; await safeUnlink(attemptPath);',
		tests: 'tests/engine.test.js',
	},
	{
		name: 'no single-stream escalation when parallel ranges fail',
		why: 'CDNs that throttle concurrent ranges become unrecoverable',
		file: src('downloader.js'),
		find: '\t\t\tif (state.cancelled || !splittable) throw e;',
		replace: '\t\t\tthrow e;',
		tests: 'tests/engine.test.js',
	},
	{
		name: 'gzip is allowed on media requests',
		why: 'transparent decompression desyncs the byte count -> "Download interrupted."',
		file: src('capture.js'),
		find: "\t\t'Accept-Encoding': 'identity',",
		replace: '',
		tests: 'tests/capture.test.js',
	},
	{
		name: 'capture requires a file extension again',
		why: 'TikTok playAddr urls have none — the whole platform falls to the backend',
		file: src('capture.js'),
		find: '\tif (MEDIA_HOST.test(s)) return true;\n\treturn TRUSTED_KINDS.has(kind);',
		replace: '\treturn false;',
		tests: 'tests/capture.test.js',
	},
	{
		name: 'the injected script requires a file extension again',
		why: 'same bug, in-page: no TikTok candidate is ever posted',
		file: src('capture.js'),
		find: '        if (!hasExt && !mediaHost && !trusted) return;',
		replace: '        if (!hasExt) return;',
		tests: 'tests/injected.test.js',
	},
	{
		name: 'scanJsonText bails on payloads without a .mp4 string',
		why: "TikTok's hydration blob is skipped before it is ever parsed",
		file: src('capture.js'),
		find: "      if (text.indexOf('.mp4') === -1 && text.indexOf('.m3u8') === -1\n          && text.indexOf('playAddr') === -1 && text.indexOf('video_versions') === -1\n          && text.indexOf('video_url') === -1 && text.indexOf('/video/tos/') === -1) return;",
		replace: "      if (text.indexOf('.mp4') === -1 && text.indexOf('.m3u8') === -1) return;",
		tests: 'tests/injected.test.js',
	},
	{
		name: 'trusty:true comes back on the probe',
		why: 'Android throws IllegalStateException and every download fails at 0%',
		file: src('downloader.js'),
		find: '\t\t\ttimeout: PROBE_TIMEOUT_MS,\n\t\t}).fetch(\'HEAD\', url, headers);',
		replace: '\t\t\ttimeout: PROBE_TIMEOUT_MS,\n\t\t\ttrusty: true,\n\t\t}).fetch(\'HEAD\', url, headers);',
		tests: 'tests/structure.test.js',
	},
	{
		name: 'the landing screen calls the backend on paste again',
		why: 'the backend wins the race and client capture can never take over',
		file: src('HomeScreen.js'),
		find: '\t// NOTE: the landing screen deliberately does NOT call the backend.',
		replace:
			'\tuseEffect(() => {\n\t\tif (browserUrl) return;\n\t\tconst t = setTimeout(() => triggerExtraction(urlInput), 450);\n\t\treturn () => clearTimeout(t);\n\t}, [urlInput, browserUrl, triggerExtraction]);\n\t// NOTE: the landing screen deliberately does NOT call the backend.',
		tests: 'tests/structure.test.js',
	},
	{
		name: 'a removed export is referenced again',
		why: 'DEFAULT_PORT never existed; the saved port was always undefined',
		file: src('storage.js'),
		find: '\tDOWNLOAD_CONNECTIONS,\n} from \'./constants\';',
		replace: "\tDOWNLOAD_CONNECTIONS,\n} from './constants';\nconst _port = DEFAULT_PORT;",
		tests: 'tests/structure.test.js',
	},
];

function runTests(files) {
	try {
		execFileSync(
			process.execPath,
			// A per-test timeout matters here: several mutations disable a guard
			// that would otherwise end a transfer, leaving a watchdog to run its
			// full 30s. Without this the mutated run takes longer than the clean
			// one by an order of magnitude.
			['--test', '--test-timeout=8000', ...files.split(' ')],
			{ cwd: ROOT, stdio: 'pipe', timeout: 120000 },
		);
		return true; // green
	} catch (e) {
		return false; // red
	}
}

// If this process is killed mid-mutation (a CI timeout, Ctrl-C), the `finally`
// below never runs and a deliberately broken file is left in src/. Restore on
// the way out. `git checkout src/` is still the backstop.
let inFlight = null;
const restoreInFlight = () => {
	if (inFlight) {
		fs.writeFileSync(inFlight.file, inFlight.original);
		inFlight = null;
	}
};
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
	process.on(sig, () => {
		restoreInFlight();
		process.exit(130);
	});
}
process.on('exit', restoreInFlight);

let survived = 0;
let killed = 0;

// Optional range, for running the (slow) set in batches: `... 0 4`
const from = Number(process.argv[2] ?? 0);
const to = Number(process.argv[3] ?? MUTATIONS.length);
const selected = MUTATIONS.slice(from, to);

console.log('Reintroducing known bugs — each one must turn the suite red.\n');

for (const m of selected) {
	const original = fs.readFileSync(m.file, 'utf8');

	if (!original.includes(m.find)) {
		console.log(`  SKIP  ${m.name}`);
		console.log(`        anchor not found in ${path.basename(m.file)} — update this mutation\n`);
		survived += 1;
		continue;
	}

	try {
		inFlight = { file: m.file, original };
		fs.writeFileSync(m.file, original.replace(m.find, m.replace));
		const green = runTests(m.tests);

		if (green) {
			survived += 1;
			console.log(`  SURVIVED  ${m.name}`);
			console.log(`            ${m.why}`);
			console.log(`            ${m.tests} stayed green — the bug is not covered\n`);
		} else {
			killed += 1;
			console.log(`  caught    ${m.name}`);
		}
	} finally {
		fs.writeFileSync(m.file, original);
		inFlight = null;
	}
}

console.log(`\n${killed} caught, ${survived} survived, ${selected.length} run`);
if (survived > 0) {
	console.log('\nA surviving mutation means that bug could come back unnoticed.');
	process.exit(1);
}
console.log('Every known bug is covered.');
