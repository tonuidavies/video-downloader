// ==========================================
// In-page download bridge.
//
// Some CDNs — TikTok's most stubbornly — will answer a HEAD from a native HTTP
// client but refuse the body. Ours reported a correct 4.81 MB size and then
// returned a 502-byte error page to expo-file-system and reset the connection
// for react-native-blob-util.
//
// The reason a native request cannot be made to look right is structural:
// `document.cookie` cannot see HttpOnly cookies, and TikTok's session cookies
// (`sessionid`, `sid_tt`) are HttpOnly. No amount of header copying fixes that.
//
// So the fetch happens where the session actually lives — inside the page. A
// `fetch(url, { credentials: 'include' })` from the WebView carries the real
// cookie jar, TLS session and origin by construction. The bytes then cross to
// native in base64 chunks and are appended to a file.
//
// Protocol (page -> native), one message per line:
//   { t:'dl', id, ev:'meta',  status, contentType, size }
//   { t:'dl', id, ev:'chunk', seq, b64 }
//   { t:'dl', id, ev:'done',  total }
//   { t:'dl', id, ev:'error', message, status, bodyPreview }
//
// Native replies by injecting `__vdAck(id, seq)`. The page waits for that ack
// before reading more, which is what stops a fast CDN from queueing the whole
// video as base64 strings in the WebView's JS heap.
// ==========================================

/** Bytes per chunk before base64. 256 KB -> ~341 KB of string per message. */
export const BRIDGE_CHUNK_BYTES = 256 * 1024;

/**
 * Largest file we will pull through the bridge.
 *
 * Every chunk is base64 (~1.33x) and crosses as a string, so this path costs
 * far more than a native download. Social clips are single-digit MB; anything
 * much larger should fail over to a native engine instead of risking the
 * WebView's heap.
 */
export const BRIDGE_MAX_BYTES = 60 * 1024 * 1024;

/** How long to wait for the page to say anything at all. */
export const BRIDGE_START_TIMEOUT_MS = 20000;
/** How long to wait between chunks before assuming the page died. */
export const BRIDGE_STALL_TIMEOUT_MS = 30000;

/**
 * Build the JS that runs inside the page to fetch one url.
 *
 * Kept as a function of (id, url) rather than a constant because each download
 * gets its own id, and the page may run several over its lifetime.
 */
export function buildBridgeScript(id, url, chunkBytes = BRIDGE_CHUNK_BYTES) {
	// JSON.stringify both values: they are attacker-influenced (a url from the
	// page) and must not be able to break out of the string literal.
	const jsId = JSON.stringify(String(id));
	const jsUrl = JSON.stringify(String(url));

	return `
(function(){
  var ID = ${jsId};
  var URL_ = ${jsUrl};
  var CHUNK = ${Number(chunkBytes) || 262144};

  window.__vdAcks = window.__vdAcks || {};

  function send(o){
    try {
      o.t = 'dl'; o.id = ID;
      window.ReactNativeWebView.postMessage(JSON.stringify(o));
    } catch(e){}
  }

  function b64(bytes){
    // btoa needs a binary string. Build it in slices — a spread over a large
    // array blows the argument limit and throws.
    var s = '';
    var SL = 8192;
    for (var i = 0; i < bytes.length; i += SL) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + SL));
    }
    return btoa(s);
  }

  function waitAck(seq){
    // Backpressure: don't read more until native has written the last chunk.
    return new Promise(function(resolve, reject){
      var waited = 0;
      var iv = setInterval(function(){
        if (window.__vdAcks[ID] >= seq) { clearInterval(iv); resolve(); }
        else if ((waited += 50) > 30000) { clearInterval(iv); reject(new Error('ack timeout')); }
      }, 50);
    });
  }

  (async function(){
    try {
      // credentials:'include' is the whole point — this carries the HttpOnly
      // session cookies a native client can never read.
      var res = await fetch(URL_, { credentials: 'include', cache: 'no-store' });

      var ct = res.headers.get('content-type') || '';
      var len = parseInt(res.headers.get('content-length') || '0', 10) || 0;
      send({ ev:'meta', status: res.status, contentType: ct, size: len });

      if (!res.ok) {
        var preview = '';
        try { preview = (await res.text()).slice(0, 300); } catch(e){}
        send({ ev:'error', message:'HTTP ' + res.status, status: res.status, bodyPreview: preview });
        return;
      }

      // A tiny text/html or json body is an error page, not a video. Say so
      // with its contents rather than writing it to disk as an .mp4.
      if (/text\\/|application\\/json/i.test(ct)) {
        var body = '';
        try { body = (await res.text()).slice(0, 300); } catch(e){}
        send({ ev:'error', message:'Not a video (' + ct + ')', status: res.status, bodyPreview: body });
        return;
      }

      var reader = res.body && res.body.getReader ? res.body.getReader() : null;
      var seq = 0;
      var total = 0;

      if (reader) {
        var pending = new Uint8Array(0);
        while (true) {
          var r = await reader.read();
          if (r.done) break;
          var incoming = r.value;

          var merged = new Uint8Array(pending.length + incoming.length);
          merged.set(pending, 0);
          merged.set(incoming, pending.length);
          pending = merged;

          while (pending.length >= CHUNK) {
            seq += 1;
            send({ ev:'chunk', seq: seq, b64: b64(pending.subarray(0, CHUNK)) });
            total += CHUNK;
            pending = pending.subarray(CHUNK);
            await waitAck(seq);
          }
        }
        if (pending.length) {
          seq += 1;
          send({ ev:'chunk', seq: seq, b64: b64(pending) });
          total += pending.length;
          await waitAck(seq);
        }
      } else {
        // No streaming reader (older WebView): fall back to one buffer.
        var buf = new Uint8Array(await res.arrayBuffer());
        for (var off = 0; off < buf.length; off += CHUNK) {
          seq += 1;
          send({ ev:'chunk', seq: seq, b64: b64(buf.subarray(off, off + CHUNK)) });
          total += Math.min(CHUNK, buf.length - off);
          await waitAck(seq);
        }
      }

      send({ ev:'done', total: total });
    } catch (e) {
      send({ ev:'error', message: (e && e.message) ? e.message : String(e) });
    }
  })();
})();
true;
`;
}

/** The ack the app injects after each chunk lands on disk. */
export const ackScript = (id, seq) =>
	`window.__vdAcks = window.__vdAcks || {}; window.__vdAcks[${JSON.stringify(
		String(id),
	)}] = ${Number(seq)}; true;`;

/**
 * Parse a bridge message.
 * @returns {null|{id:string, ev:string, [k:string]:any}}
 */
export function parseBridgeMessage(raw) {
	let msg;
	try {
		msg = JSON.parse(raw);
	} catch (e) {
		return null;
	}
	if (!msg || msg.t !== 'dl' || !msg.id || !msg.ev) return null;
	return msg;
}

/**
 * Turn a bridge `error` event into something worth showing.
 *
 * The body preview is the point: it is the first thing in this whole saga that
 * says what the CDN actually replied, rather than what we inferred.
 */
export function bridgeErrorMessage(msg) {
	const parts = [];
	if (msg.message) parts.push(msg.message);
	if (msg.status) parts.push(`status ${msg.status}`);
	if (msg.bodyPreview) {
		parts.push(`response: ${String(msg.bodyPreview).replace(/\s+/g, ' ').slice(0, 160)}`);
	}
	return parts.join(' · ') || 'The page could not fetch this video.';
}
