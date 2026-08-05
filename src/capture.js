// ==========================================
// Client-side media capture.
//
// Everything here runs INSIDE the WebView, before the page's own scripts. The
// goal is to learn the real CDN url of whatever the user is watching without
// ever asking our backend — that is what makes the download instant and keeps
// server bandwidth at zero.
//
// We attack it from seven angles, because no single one covers every site:
//
//   1. Meta tags          og:video, twitter:player:stream          (most sites)
//   2. Embedded JSON      video_versions / playback_url / playAddr (Instagram, TikTok)
//   3. Network responses  fetch + XHR JSON bodies are scanned      (SPA navigation)
//   4. Network requests   fetch + XHR urls                          (fallback)
//   5. <video> elements   currentSrc + <source> children            (universal)
//   6. Resource Timing    media already loaded before we hooked in  (late injection)
//   7. MediaSource        detects DASH/MSE so we can bail to the backend *fast*
//                         instead of waiting out a timeout
//
// Candidates are ranked; the app keeps the best one per page.
// ==========================================
import { ENABLE_SEGMENT_STREAMS } from './constants';

// ---- ranking ---------------------------------------------------------------
// Higher wins. Anything >= ARM_THRESHOLD is trustworthy enough to arm the
// download button on its own.
export const RANK = {
	json: 5, // structured video_versions / playAddr — has dimensions, full file
	og: 4, // og:video meta — canonical full file
	sigi: 4, // TikTok hydration state
	video: 3, // <video src> — full file unless it's a blob
	hls: 3, // .m3u8 — assembled from segments on-device
	dash: 3, // .mpd — same
	net: 1, // bare .mp4 seen on the wire — may be a DASH segment
	mse: 0, // MediaSource in use — signal only, never a real url
};

export const ARM_THRESHOLD = 3;

/**
 * Kinds that are manifests rather than files: there is no single url to
 * download, so the segment path assembles them (see manifest.js).
 */
export const MANIFEST_KINDS = new Set(['hls', 'dash']);
export const isManifestKind = (kind) =>
	ENABLE_SEGMENT_STREAMS && MANIFEST_KINDS.has(kind);

/**
 * Kinds the client cannot turn into a file, so the backend has to.
 *
 * With segment streaming enabled that is only `mse` (MediaSource in use, no url
 * yet) — a `.m3u8` or `.mpd` usually appears on the wire a moment later and is
 * assembled locally. With it disabled, manifests go to the backend as before.
 */
export const isBackendSignal = (kind) =>
	kind === 'mse' || (!ENABLE_SEGMENT_STREAMS && MANIFEST_KINDS.has(kind));

// ---- url hygiene -----------------------------------------------------------

/** Un-escape JSON/HTML-escaped urls captured from page source. */
export const cleanUrl = (u = '') =>
	String(u)
		.replace(/\\u002[fF]/g, '/')
		.replace(/\\u0026/gi, '&')
		.replace(/\\\//g, '/')
		.replace(/&amp;/g, '&')
		.trim();

/**
 * Facebook/Instagram serve DASH by requesting byte slices of the *same* file
 * via `bytestart`/`byteend`. Dropping those params turns a segment url back
 * into the complete progressive file — which is exactly what we want to grab.
 */
export const stripByteRange = (u = '') => {
	const s = String(u);
	const q = s.indexOf('?');
	if (q === -1) return s;

	const base = s.slice(0, q);
	const hashAt = s.indexOf('#', q);
	const query = hashAt === -1 ? s.slice(q + 1) : s.slice(q + 1, hashAt);
	const hash = hashAt === -1 ? '' : s.slice(hashAt);

	// Rebuild the query from surviving params — a regex-and-patch approach
	// leaves `?&` stragglers, and some CDNs reject a malformed query outright.
	const kept = query.split('&').filter((p) => p && !/^byte(start|end)=/i.test(p));
	return kept.length ? `${base}?${kept.join('&')}${hash}` : `${base}${hash}`;
};

export const normalizeMediaUrl = (u = '') => stripByteRange(cleanUrl(u));

const MEDIA_EXT = /\.(mp4|m4v|mov|webm|m4a|jpg|jpeg|png|heic)(\?|$|&)/i;

/**
 * Media CDNs that serve extension-less urls.
 *
 * TikTok is the reason this exists: a playAddr looks like
 *   https://v16-webapp-prime.tiktok.com/video/tos/useast2a/.../oEBxyz?a=1988&...
 * — no `.mp4` anywhere. Requiring an extension silently dropped every TikTok
 * capture and pushed the whole platform onto the backend.
 */
const MEDIA_HOST = /tiktokcdn|tiktokv|tiktok\.com|muscdn|byteicdn|bytedance|\/video\/tos\//i;

/** TikTok's media CDN hosts, which need a ranged request (see cdnHeaders). */
const TIKTOK_MEDIA = /tiktokcdn|tiktokv|tiktok\.com|muscdn|byteicdn|\/video\/tos\//i;

/** Assets that are never the thing the user wants, extension or not. */
const NON_MEDIA_EXT = /\.(html?|js|css|json|svg|ico|woff2?|ttf|txt|xml)(\?|$|&)/i;

/**
 * Sources that only ever point at media, so they don't need to prove it with a
 * file extension. `net` is excluded on purpose — it sees every request the page
 * makes, so it has to be held to a stricter standard.
 */
const TRUSTED_KINDS = new Set(['og', 'json', 'sigi', 'video']);

/**
 * @param {string} u
 * @param {string} [kind] where the url came from; trusted sources are allowed
 *                        to be extension-less
 */
export const looksLikeMediaUrl = (u = '', kind = 'net') => {
	const s = String(u);
	if (!/^https?:\/\//i.test(s)) return false;
	// Manifests are media even though they contain no media themselves.
	if (/\.(m3u8|mpd)(\?|$)/i.test(s)) return true;
	if (NON_MEDIA_EXT.test(s)) return false;
	if (MEDIA_EXT.test(s)) return true;
	if (MEDIA_HOST.test(s)) return true;
	return TRUSTED_KINDS.has(kind);
};

/**
 * Audio-only renditions.
 *
 * X and Facebook publish audio and video as separate tracks. An audio track
 * downloads perfectly and leaves the user with a silent file — a success by
 * every other measure in this app, which is exactly why it has to be refused
 * by name rather than ranked low.
 */
export const AUDIO_ONLY = /\/aud\/|mp4a|\/audio\/|audio_only|\.m4a(\?|$)/i;

/** Junk the CDN serves that is never the thing the user wants. */
export const isJunkUrl = (u = '') => {
	const s = String(u).toLowerCase();
	return (
		s.includes('/login') ||
		s.includes('playback1.mp4') ||
		s.includes('/tracking') ||
		s.includes('sprite') ||
		s.startsWith('blob:') ||
		s.startsWith('data:')
	);
};

// ---- request headers the CDNs expect --------------------------------------

export const MOBILE_UA =
	'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 ' +
	'(KHTML, like Gecko) Chrome/138.0 Mobile Safari/537.36';

export const refererFor = (u = '') => {
	const s = String(u).toLowerCase();
	if (s.includes('instagram.') || s.includes('cdninstagram') || s.includes('threads.'))
		return 'https://www.instagram.com/';
	if (s.includes('facebook.') || s.includes('fbcdn') || s.includes('fb.watch'))
		return 'https://www.facebook.com/';
	if (s.includes('tiktok') || s.includes('muscdn') || s.includes('tiktokcdn'))
		return 'https://www.tiktok.com/';
	if (s.includes('pinterest') || s.includes('pinimg') || s.includes('pin.it'))
		return 'https://www.pinterest.com/';
	if (s.includes('reddit') || s.includes('redd.it'))
		return 'https://www.reddit.com/';
	if (s.includes('twitter') || s.includes('x.com') || s.includes('twimg'))
		return 'https://twitter.com/';
	if (s.includes('vimeo')) return 'https://vimeo.com/';
	return null;
};

/**
 * Headers for the direct-to-CDN fetch.
 *
 * NOTE: our backend API key must never appear here — these requests go to
 * Instagram/TikTok, not to us. Leaking it would also give the CDN an unusual
 * header to fingerprint and block on.
 */
/** `https://scontent.cdninstagram.com/x` → `cdninstagram.com` (rough eTLD+1). */
export const registrableDomain = (u = '') => {
	try {
		const host = new URL(String(u)).hostname.toLowerCase();
		const parts = host.split('.');
		if (parts.length <= 2) return host;
		// Handle the common two-label public suffixes (co.uk, com.au, …).
		const tail2 = parts.slice(-2).join('.');
		if (/^(co|com|net|org|gov|ac)\.[a-z]{2}$/.test(tail2)) {
			return parts.slice(-3).join('.');
		}
		return tail2;
	} catch (e) {
		return '';
	}
};

export const cdnHeaders = ({ pageUrl, mediaUrl, cookie } = {}) => {
	const referer = refererFor(mediaUrl || '') || refererFor(pageUrl || '');
	const h = {
		'User-Agent': MOBILE_UA,
		Accept: '*/*',
		'Accept-Language': 'en-US,en;q=0.9',
		// Force an uncompressed body. OkHttp otherwise adds `Accept-Encoding:
		// gzip` on our behalf and decompresses transparently, which desyncs the
		// byte count from the advertised Content-Length — and blob-util treats
		// any mismatch as "Download interrupted." Media is already compressed,
		// so there is nothing to lose here.
		'Accept-Encoding': 'identity',
	};
	// Deliberately no Origin header. A browser doesn't send one for a simple
	// media GET, so adding it makes the request look like a CORS fetch and some
	// CDNs answer differently (or refuse).
	if (referer) h.Referer = referer;

	// Cookies go only to the domain that set them. The capture script reads
	// `document.cookie` from the page, so forwarding it to whatever host serves
	// the media would leak (say) an instagram.com session to fbcdn.net. Media
	// CDN urls are signed anyway, so this costs us nothing in practice.
	const pageDomain = registrableDomain(pageUrl);
	if (cookie && pageDomain && pageDomain === registrableDomain(mediaUrl)) {
		h.Cookie = cookie;
	}

	// TikTok's video CDN answers an unranged GET with a near-empty body — you
	// get a few hundred bytes instead of the video. Asking for `bytes=0-`
	// (the whole file, expressed as a range) makes it serve the real thing.
	//
	// This went unnoticed while the parallel engine was in use, because every
	// chunk request was ranged by definition. Switching to a single unranged
	// stream is what exposed it, and TikTok was the only platform affected.
	//
	// Kept narrow on purpose: Instagram, Facebook, Pinterest, X and Threads all
	// work without it, and there is no reason to change requests that work.
	if (TIKTOK_MEDIA.test(String(mediaUrl || ''))) {
		h.Range = 'bytes=0-';
	}

	return h;
};

// ===========================================================================
// The injected script
// ===========================================================================
// Kept ES5-ish and wrapped in try/catch everywhere: a throw in here would break
// the host page, and a broken Instagram is a lot more visible than a missed
// capture.
export const INJECTED_JS = `
(function(){
  if (window.__vd2) return true;
  window.__vd2 = true;

  var seen = {};
  var MAX_SCAN = 2000000;

  function send(o){
    try { window.ReactNativeWebView.postMessage(JSON.stringify(o)); } catch(e){}
  }

  function meta(p){
    try {
      var e = document.querySelector('meta[property="'+p+'"]')
           || document.querySelector('meta[name="'+p+'"]');
      return e ? e.content : null;
    } catch(e){ return null; }
  }

  // ---- heartbeat ----------------------------------------------------------
  // Reports that this script is alive and what it can see. Without it,
  // "nothing captured" is ambiguous: a page behind a login wall, a page whose
  // CSP blocked the injection, and a page that simply has not played yet all
  // look identical from the app side — and they need different fixes.
  function diag(when){
    try {
      var vids = document.getElementsByTagName('video');
      var pw = document.querySelector('input[type="password"]');
      send({
        t: 'diag',
        when: when,
        host: location.hostname,
        videos: vids ? vids.length : 0,
        // A blob src means MSE: the real urls exist only on the wire.
        blobSrc: !!(vids && vids[0] && String(vids[0].src||'').indexOf('blob:') === 0),
        login: !!pw || /log ?in|sign ?up/i.test(String(document.title||'')),
        og: !!meta('og:video'),
        title: String(document.title||'').slice(0, 80)
      });
    } catch(e){}
  }

  function pageInfo(){
    var o = {};
    var t = meta('og:title') || document.title;
    var im = meta('og:image');
    if (t) o.title = String(t).slice(0, 200);
    if (im) o.thumb = im;
    try { if (document.cookie) o.cookie = document.cookie; } catch(e){}
    return o;
  }

  // ---- report one candidate -----------------------------------------------
  function post(url, kind, extra){
    try {
      if (!url || typeof url !== 'string') return;
      if (url.indexOf('blob:') === 0 || url.indexOf('data:') === 0) return;
      if (url.indexOf('http') !== 0) return;

      // Extension test. Plenty of media CDNs serve no extension at all —
      // TikTok playAddr urls are /video/tos/... with none — so a trusted
      // source (og / embedded JSON / <video>) is taken at its word, while a
      // bare network hit still has to look like media.
      var isHls = url.indexOf('.m3u8') > -1;
      var isDash = url.indexOf('.mpd') > -1;
      if (isHls || isDash) {
        // A manifest, not a file. The app assembles it from segments.
        kind = isHls ? 'hls' : 'dash';
      } else {
        var hasExt = /\\.(mp4|m4v|mov|webm|m4a)(\\?|$|&)/i.test(url);
        var mediaHost = /tiktokcdn|tiktokv|tiktok\\.com|muscdn|byteicdn|bytedance|\\/video\\/tos\\//i.test(url);
        var nonMedia = /\\.(html?|js|css|json|svg|ico|woff2?|ttf|txt|xml)(\\?|$|&)/i.test(url);
        var trusted = kind === 'og' || kind === 'json' || kind === 'sigi' || kind === 'video';
        if (nonMedia) return;
        if (!hasExt && !mediaHost && !trusted) return;
      }

      var key = kind + '|' + url;
      if (seen[key]) return;
      seen[key] = 1;

      var msg = { t:'media', url:url, kind:kind, page:location.href };
      var info = pageInfo();
      for (var k in info) msg[k] = info[k];
      if (extra) for (var j in extra) msg[j] = extra[j];
      send(msg);
    } catch(e){}
  }

  function signal(kind){
    try {
      if (seen['sig|'+kind]) return;
      seen['sig|'+kind] = 1;
      send({ t:'media', kind:kind, url:null, page:location.href, signal:true });
    } catch(e){}
  }

  // ---- 2. structured JSON --------------------------------------------------
  function unescapeJson(s){
    return s.replace(/\\\\u002[fF]/g,'/').replace(/\\\\u0026/g,'&').replace(/\\\\\\//g,'/');
  }

  function scanJsonText(text){
    try {
      if (!text || text.length > MAX_SCAN) return;
      // Cheap bail-out for payloads that clearly hold no media. It cannot key
      // on '.mp4' alone: TikTok's playAddr has no extension, so doing that
      // skipped every TikTok hydration blob before it was ever parsed.
      if (text.indexOf('.mp4') === -1 && text.indexOf('.m3u8') === -1
          && text.indexOf('playAddr') === -1 && text.indexOf('video_versions') === -1
          && text.indexOf('video_url') === -1 && text.indexOf('/video/tos/') === -1) return;
      var s = unescapeJson(text);

      // Instagram / Facebook: video_versions is an ordered array, best first.
      var vv = s.match(/"video_versions"\\s*:\\s*(\\[[^\\]]*\\])/);
      if (vv) {
        try {
          var arr = JSON.parse(vv[1]);
          for (var i=0;i<arr.length;i++){
            if (arr[i] && arr[i].url)
              post(arr[i].url, 'json', { width: arr[i].width, height: arr[i].height });
          }
        } catch(e){}
      }

      // X / Twitter: video_info.variants lists the renditions, and the ones
      // with content_type video/mp4 are the COMBINED progressive files. What
      // the page puts on the wire instead is /vid/avc1/… and /aud/mp4a/… —
      // separate video and audio tracks, which is why downloading what we saw
      // gave a corrupt or silent file. Highest bitrate wins.
      try {
        var vre = /"variants"\\s*:\\s*(\\[[^\\]]*\\])/g;
        var vm;
        while ((vm = vre.exec(s)) !== null) {
          try {
            var vs = JSON.parse(vm[1]);
            var best = null;
            for (var q=0;q<vs.length;q++){
              var it = vs[q];
              if (!it || !it.url) continue;
              if (String(it.content_type||it.type||'').indexOf('mp4') === -1) continue;
              if (!best || (it.bitrate||0) > (best.bitrate||0)) best = it;
            }
            if (best) post(best.url, 'json');
          } catch(e){}
        }
      } catch(e){}

      // Single-url keys used across Meta / TikTok / Twitter.
      //
      // The Meta ones carry more weight than they look: a Facebook page only
      // ever exposes per-representation DASH urls on the wire (video with no
      // audio), so these keys are the sole source of a progressive file that
      // actually has sound.
      var keys = ['playback_url','progressive_url','video_url','browser_native_hd_url',
                  'browser_native_sd_url','playable_url','playable_url_quality_hd',
                  'hd_src','sd_src','hd_src_no_ratelimit','sd_src_no_ratelimit',
                  'playAddr','downloadAddr','contentUrl','src_url'];
      for (var k=0;k<keys.length;k++){
        var re = new RegExp('"'+keys[k]+'"\\\\s*:\\\\s*"([^"]+)"','g');
        var m;
        while ((m = re.exec(s)) !== null) post(m[1], 'json');
      }
    } catch(e){}
  }

  // ---- 1/5/6. DOM + timing -------------------------------------------------
  function scanDom(){
    try {
      var v = meta('og:video') || meta('og:video:url') || meta('og:video:secure_url')
           || meta('twitter:player:stream');
      if (v) post(v, 'og');

      var sigi = document.getElementById('SIGI_STATE')
              || document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__');
      if (sigi) scanJsonText(sigi.textContent || '');

      var blocks = document.querySelectorAll('script[type="application/json"],script[type="application/ld+json"]');
      for (var b=0;b<blocks.length;b++) scanJsonText(blocks[b].textContent || '');

      var vids = document.getElementsByTagName('video');
      for (var i=0;i<vids.length;i++){
        var el = vids[i];
        var s = el.currentSrc || el.src;
        if (s) post(s, 'video');
        else if ((el.src||'').indexOf('blob:') === 0) signal('mse');
        var srcs = el.getElementsByTagName('source');
        for (var j=0;j<srcs.length;j++) if (srcs[j].src) post(srcs[j].src, 'video');
      }

      if (window.performance && performance.getEntriesByType) {
        var res = performance.getEntriesByType('resource');
        for (var r=0;r<res.length;r++) post(res[r].name, 'net');
      }
    } catch(e){}
  }

  // ---- 3/4. network hooks --------------------------------------------------
  try {
    var of = window.fetch;
    window.fetch = function(){
      var input = arguments[0];
      try { post((input && input.url) ? input.url : input, 'net'); } catch(e){}
      var p = of.apply(this, arguments);
      try {
        return p.then(function(res){
          try {
            var ct = (res.headers && res.headers.get('content-type')) || '';
            if (ct.indexOf('json') > -1 || ct.indexOf('javascript') > -1) {
              res.clone().text().then(scanJsonText).catch(function(){});
            }
          } catch(e){}
          return res;
        });
      } catch(e){ return p; }
    };
  } catch(e){}

  try {
    var ox = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function(method, url){
      try {
        post(url, 'net');
        this.addEventListener('load', function(){
          try {
            if (this.responseType === '' || this.responseType === 'text')
              scanJsonText(this.responseText || '');
          } catch(e){}
        });
      } catch(e){}
      return ox.apply(this, arguments);
    };
  } catch(e){}

  // ---- 7. MediaSource / blob detection ------------------------------------
  try {
    if (window.MediaSource) {
      var oab = MediaSource.prototype.addSourceBuffer;
      MediaSource.prototype.addSourceBuffer = function(){
        signal('mse');
        return oab.apply(this, arguments);
      };
    }
  } catch(e){}

  // ---- manual rescan -------------------------------------------------------
  // The app calls this when the user taps Download and nothing is armed yet.
  //
  // It clears the dedupe map first, so everything the page can offer is posted
  // again — the app may have discarded a candidate, or the user may have
  // pressed play since the last scan and the real urls only exist now. This is
  // what the download button should do on a client-side downloader: look
  // harder at the page. It must never mean "ask a server".
  window.__vdRescan = function(){
    try { seen = {}; } catch(e){}
    try { scanDom(); } catch(e){}
    try { diag('rescan'); } catch(e){}
    return true;
  };

  // ---- scheduling ----------------------------------------------------------
  diag('load');
  try { setTimeout(function(){ diag('3s'); }, 3000); } catch(e){}
  scanDom();

  try {
    var mo = new MutationObserver(function(){ scanDom(); });
    mo.observe(document.documentElement || document, {
      childList:true, subtree:true, attributes:true,
      attributeFilter:['src','content','currentSrc']
    });
  } catch(e){}

  // Decaying poll: dense early (SPA hydration), then backing off. Covers the
  // case where a tap starts playback well after load.
  var n = 0;
  var iv = setInterval(function(){
    scanDom();
    if (++n > 40) clearInterval(iv);
  }, 400);

  document.addEventListener('play', scanDom, true);
  window.addEventListener('load', scanDom);

  true;
})();
true;
`;

// ===========================================================================
// App-side message handling
// ===========================================================================

/**
 * Turn a raw WebView message into a normalized candidate, or null if it is not
 * usable. Signals (`mse`/`hls` with no url) come back with `signal: true` so the
 * caller can jump straight to the backend instead of waiting out a timer.
 */
/**
 * Heartbeat from the injected script, or null.
 *
 * Never a download candidate — it only describes what the page looked like.
 */
export function parseDiagMessage(raw) {
	let msg;
	try {
		msg = JSON.parse(raw);
	} catch (e) {
		return null;
	}
	if (!msg || msg.t !== 'diag') return null;
	return {
		when: msg.when || '?',
		host: msg.host || '',
		videos: Number(msg.videos) || 0,
		blobSrc: !!msg.blobSrc,
		login: !!msg.login,
		og: !!msg.og,
		title: msg.title || '',
	};
}

export function parseCaptureMessage(raw) {
	let msg;
	try {
		msg = JSON.parse(raw);
	} catch (e) {
		return null;
	}
	if (!msg || msg.t !== 'media') return null;

	const kind = msg.kind || 'net';
	const rank = RANK[kind] != null ? RANK[kind] : 1;

	if (msg.signal || !msg.url) {
		return { signal: true, kind, rank, page: msg.page || null };
	}

	// Segment streaming disabled: a manifest is something only the backend can
	// turn into a file, so report it as a signal rather than arming on a url the
	// downloader would try to fetch as if it were the video.
	if (MANIFEST_KINDS.has(kind) && !ENABLE_SEGMENT_STREAMS) {
		return { signal: true, kind, rank: RANK.mse, page: msg.page || null };
	}

	const url = normalizeMediaUrl(msg.url);
	if (!looksLikeMediaUrl(url, kind) || isJunkUrl(url)) return null;

	// Never arm on an audio track. It downloads cleanly and saves a silent
	// video, so there is no later check that would catch it.
	if (AUDIO_ONLY.test(url)) return null;

	return {
		signal: false,
		kind,
		rank,
		url,
		page: msg.page || null,
		title: msg.title || null,
		thumb: msg.thumb || null,
		cookie: msg.cookie || null,
		width: Number(msg.width) || null,
		height: Number(msg.height) || null,
	};
}

/** Build the app's media object from a winning capture candidate. */
export function mediaFromCapture(cand, pageUrl) {
	const manifest = isManifestKind(cand.kind);
	return {
		title: cand.title || 'Video',
		thumbnail: cand.thumb || null,
		sourceUrl: pageUrl,
		_source: 'client',
		_kind: cand.kind,
		formats: [
			{
				_key: '0',
				url: cand.url,
				directUrl: cand.url,
				headers: cdnHeaders({
					pageUrl,
					mediaUrl: cand.url,
					cookie: cand.cookie,
				}),
				// Tells the download manager to assemble this from segments rather
				// than range-request it — there is no single file to range.
				isManifest: manifest,
				manifestKind: manifest ? cand.kind : null,
				mimeType: /\.(jpg|jpeg|png|heic)/i.test(cand.url)
					? 'image/jpeg'
					: 'video/mp4',
				quality: cand.height ? `${cand.height}p` : manifest ? 'Stream' : 'HD',
				width: cand.width,
				height: cand.height,
				type: 'video',
			},
		],
	};
}
