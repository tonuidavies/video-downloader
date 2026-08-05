// ==========================================
// X / Twitter: ask the page's own embed API for the video.
//
// Why this exists
// ---------------
// Every other platform hands us a progressive file somewhere — an og:video, a
// video_versions array, a playAddr. X does not. What an X status page puts on
// the wire is HLS renditions: `/vid/avc1/…` is video with no audio, and
// `/aud/mp4a/…` is the audio, as separate files. Downloading either one
// SUCCEEDS and gives the user a silent clip or a few KB of nothing, which is
// exactly what happened. Joining them needs a muxer this app does not have.
//
// The combined mp4 does exist — X publishes it in `video_info.variants` — but
// only inside an API response the page fetches for itself. Reading that off
// the wire proved unreliable: the response shape and content-type vary, and by
// the time it arrives the user has usually already tapped Download.
//
// So this asks for it directly, from the endpoint X provides for embedding
// tweets on other sites. It is the same data the page uses, it is public
// (which is why no cookies are needed here — the session-cookie machinery in
// cookies.js is what makes the DOWNLOAD work, and it still applies), and it
// answers in one request with every rendition and its bitrate.
// ==========================================

/**
 * The status id out of any X / Twitter url, or null.
 *
 * Handles x.com, twitter.com, mobile.twitter.com, with or without a trailing
 * path (`/photo/1`, `/video/1`) and any query string.
 */
export function tweetIdFrom(url = '') {
	// The host must be x.com or twitter.com itself, or a subdomain of one —
	// hence `//` or `.` before it. Matching the bare substring would accept
	// `evil.com/x.com/a/status/1`.
	const m = /(?:\/\/|\.)(?:x|twitter)\.com\/[^/]+\/status(?:es)?\/(\d+)/i.exec(
		String(url),
	);
	return m ? m[1] : null;
}

/**
 * The token the syndication endpoint expects.
 *
 * Derived from the id rather than issued: the endpoint checks that the caller
 * did this arithmetic, which is a token in the "prove you know the recipe"
 * sense, not a credential. Reproduced here so the request looks like the one
 * an embed would make.
 */
export function syndicationToken(id) {
	try {
		return ((Number(id) / 1e15) * Math.PI)
			.toString(36)
			.replace(/(0+|\.)/g, '');
	} catch (e) {
		return '';
	}
}

export const syndicationUrl = (id) =>
	`https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${syndicationToken(id)}`;

/**
 * Pick the best progressive mp4 out of a syndication payload.
 *
 * Deliberately ignores anything that is not `video/mp4`: the m3u8 variant is
 * the HLS master, which leads straight back to the separate-track problem this
 * module exists to avoid.
 *
 * @returns {{url:string, width:number|null, height:number|null}|null}
 */
export function bestVariant(payload) {
	const media =
		payload?.mediaDetails ||
		payload?.video?.variants ||
		payload?.extended_entities?.media ||
		null;
	if (!media) return null;

	// Two shapes are in the wild: a mediaDetails array whose entries hold
	// video_info.variants, and a bare video.variants.
	const variants = [];
	const push = (v) => {
		if (v && v.url && /mp4/i.test(v.content_type || v.type || '')) variants.push(v);
		else if (v && v.src && /mp4/i.test(v.type || '')) {
			variants.push({ url: v.src, bitrate: v.bitrate || 0 });
		}
	};

	if (Array.isArray(media)) {
		media.forEach((m) => {
			if (m?.video_info?.variants) m.video_info.variants.forEach(push);
			else push(m);
		});
	}

	if (!variants.length) return null;

	// Highest bitrate is the highest quality; where the bitrate is missing,
	// the resolution in the path is the tiebreak.
	const scored = variants.map((v) => {
		const wh = /(\d{3,4})x(\d{3,4})/.exec(v.url);
		return {
			url: v.url,
			width: wh ? Number(wh[1]) : null,
			height: wh ? Number(wh[2]) : null,
			score: Number(v.bitrate) || (wh ? Number(wh[2]) : 0),
		};
	});
	scored.sort((a, b) => b.score - a.score);
	return scored[0];
}

/**
 * Resolve an X status url to a single progressive mp4.
 *
 * @param {string} pageUrl
 * @param {typeof fetch} [fetchImpl] injectable for tests
 * @returns {Promise<{url:string,width:number|null,height:number|null}|null>}
 */
export async function resolveTweetVideo(pageUrl, fetchImpl) {
	const id = tweetIdFrom(pageUrl);
	if (!id) return null;

	const doFetch = fetchImpl || globalThis.fetch;
	if (!doFetch) return null;

	try {
		const res = await doFetch(syndicationUrl(id), {
			headers: {
				// The endpoint serves embeds; without a browser-ish UA it can
				// answer with an error body that still carries a 200.
				'User-Agent':
					'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36',
				Accept: 'application/json',
			},
		});
		if (!res || !res.ok) return null;
		const payload = await res.json();
		return bestVariant(payload);
	} catch (e) {
		// A failure here is not fatal: capture carries on, and the page may
		// still yield something usable.
		return null;
	}
}
