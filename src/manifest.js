// ==========================================
// HLS and DASH manifest parsing.
//
// These formats don't publish a file — they publish a *list* of segments. There
// is no url to range-request, so the only way to get the video is to fetch every
// segment and join them.
//
// The happy path needs no native code at all: an fMP4 init segment followed by
// its media segments, concatenated in order, IS a valid MP4. That covers modern
// HLS (`#EXT-X-MAP`) and most DASH.
//
// What we deliberately do NOT attempt:
//   * separate audio and video representations — joining those is muxing, not
//     concatenation, and needs a real muxer. We detect it and decline so the
//     caller can fall back to the backend rather than saving a silent video.
//   * MPEG-TS segments — they concatenate into a valid stream, but Android's
//     MediaStore won't index a .ts, so the result wouldn't reach the gallery.
// ==========================================

/** What a caller gets back when a manifest can't be handled on-device. */
export class UnsupportedManifestError extends Error {
	constructor(message, reason) {
		super(message);
		this.reason = reason; // 'separate-audio' | 'transport-stream' | 'empty' | 'parse'
	}
}

export const isHlsUrl = (u = '') => /\.m3u8(\?|$)/i.test(String(u));
export const isDashUrl = (u = '') => /\.mpd(\?|$)/i.test(String(u));
export const isManifestUrl = (u = '') => isHlsUrl(u) || isDashUrl(u);

/**
 * Resolve a possibly-relative manifest reference against its manifest url.
 * Segment lists are full of bare filenames, so this gets used on every line.
 */
export function resolveUrl(base, ref) {
	const r = String(ref || '').trim();
	if (!r) return '';
	if (/^https?:\/\//i.test(r)) return r;
	try {
		return new URL(r, base).toString();
	} catch (e) {
		// Hand-rolled fallback for engines without a lenient URL parser.
		const b = String(base).split('?')[0];
		if (r.startsWith('/')) {
			const m = /^(https?:\/\/[^/]+)/i.exec(b);
			return m ? m[1] + r : r;
		}
		return b.replace(/[^/]*$/, '') + r;
	}
}

// ===========================================================================
// HLS
// ===========================================================================

const attr = (line, name) => {
	// Attribute lists are comma-separated but values may be quoted and contain
	// commas (CODECS="avc1.4d401f,mp4a.40.2"), so match the quoted form first.
	const quoted = new RegExp(`${name}="([^"]*)"`).exec(line);
	if (quoted) return quoted[1];
	const bare = new RegExp(`${name}=([^,\\s]+)`).exec(line);
	return bare ? bare[1] : null;
};

/** Is this a master playlist (a list of variants) or a media playlist? */
export const isMasterPlaylist = (text = '') => /#EXT-X-STREAM-INF/i.test(text);

/**
 * Parse a master playlist into its variants, best first.
 * @returns {Array<{url:string, bandwidth:number, width:?number, height:?number, codecs:?string}>}
 */
export function parseHlsMaster(text, manifestUrl) {
	const lines = String(text).split(/\r?\n/);
	const variants = [];

	for (let i = 0; i < lines.length; i += 1) {
		const line = lines[i].trim();
		if (!/^#EXT-X-STREAM-INF/i.test(line)) continue;

		// The uri is the next non-comment, non-blank line.
		let uri = '';
		for (let j = i + 1; j < lines.length; j += 1) {
			const next = lines[j].trim();
			if (!next || next.startsWith('#')) continue;
			uri = next;
			break;
		}
		if (!uri) continue;

		const res = attr(line, 'RESOLUTION');
		const [w, h] = res ? res.toLowerCase().split('x').map(Number) : [null, null];

		variants.push({
			url: resolveUrl(manifestUrl, uri),
			bandwidth: Number(attr(line, 'BANDWIDTH')) || 0,
			width: w || null,
			height: h || null,
			codecs: attr(line, 'CODECS'),
		});
	}

	// Prefer resolution, then bitrate — bandwidth alone can rank a high-bitrate
	// low-resolution variant above a better one.
	variants.sort((a, b) => (b.height || 0) - (a.height || 0) || b.bandwidth - a.bandwidth);
	return variants;
}

/**
 * Parse a media playlist into an ordered segment list.
 * @returns {{initUrl:?string, segments:string[], durationSec:number, isTs:boolean}}
 */
export function parseHlsMedia(text, manifestUrl) {
	const lines = String(text).split(/\r?\n/);
	const segments = [];
	let initUrl = null;
	let durationSec = 0;

	for (const raw of lines) {
		const line = raw.trim();
		if (!line) continue;

		if (/^#EXT-X-MAP/i.test(line)) {
			// The initialisation segment. Without this an fMP4 stream is unplayable,
			// so it must be the first thing written.
			const uri = attr(line, 'URI');
			if (uri) initUrl = resolveUrl(manifestUrl, uri);
			continue;
		}

		if (/^#EXTINF/i.test(line)) {
			const d = /#EXTINF:\s*([\d.]+)/i.exec(line);
			if (d) durationSec += Number(d[1]) || 0;
			continue;
		}

		if (line.startsWith('#')) continue;
		segments.push(resolveUrl(manifestUrl, line));
	}

	// Transport-stream segments concatenate fine but won't index in the gallery.
	const isTs = segments.some((s) => /\.ts(\?|$)/i.test(s));

	return { initUrl, segments, durationSec, isTs };
}

// ===========================================================================
// DASH
// ===========================================================================

const tagBlocks = (xml, tag) => {
	const out = [];
	const re = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>|<${tag}\\b[^>]*/>`, 'gi');
	let m;
	// eslint-disable-next-line no-cond-assign
	while ((m = re.exec(xml)) !== null) out.push(m[0]);
	return out;
};

const xmlAttr = (frag, name) => {
	const m = new RegExp(`\\b${name}="([^"]*)"`, 'i').exec(frag);
	return m ? m[1] : null;
};

/** `$Number$` / `$RepresentationID$` templating, per the DASH spec. */
const fillTemplate = (tpl, { id, number, time }) =>
	String(tpl)
		.replace(/\$RepresentationID\$/g, id == null ? '' : String(id))
		.replace(/\$Number(%0(\d+)d)?\$/g, (_m, _p, width) =>
			width ? String(number).padStart(Number(width), '0') : String(number),
		)
		.replace(/\$Time\$/g, time == null ? '' : String(time))
		.replace(/\$\$/g, '$');

/**
 * Parse an MPD into an ordered segment list for the best video representation.
 *
 * Throws {@link UnsupportedManifestError} when audio lives in its own
 * AdaptationSet — concatenating those would give a silent video, and combining
 * them properly is muxing.
 */
export function parseDash(xml, manifestUrl) {
	const text = String(xml);

	// A BaseURL at the top level rebases every relative reference below it.
	const rootBase = /<BaseURL>([^<]+)<\/BaseURL>/i.exec(text);
	const base = rootBase ? resolveUrl(manifestUrl, rootBase[1].trim()) : manifestUrl;

	const sets = tagBlocks(text, 'AdaptationSet');
	const kindOf = (s) => {
		const ct = (xmlAttr(s, 'contentType') || xmlAttr(s, 'mimeType') || '').toLowerCase();
		if (ct.includes('video')) return 'video';
		if (ct.includes('audio')) return 'audio';
		return 'unknown';
	};

	const videoSets = sets.filter((s) => kindOf(s) === 'video');
	const audioSets = sets.filter((s) => kindOf(s) === 'audio');

	if (videoSets.length && audioSets.length) {
		throw new UnsupportedManifestError(
			'This video keeps audio and video in separate streams, which needs a muxer.',
			'separate-audio',
		);
	}

	const pool = videoSets.length ? videoSets : sets;
	if (!pool.length) {
		throw new UnsupportedManifestError('No playable streams in the manifest.', 'empty');
	}

	// Best representation across the chosen sets, by height then bandwidth.
	let best = null;
	let bestSet = null;
	for (const set of pool) {
		for (const rep of tagBlocks(set, 'Representation')) {
			const height = Number(xmlAttr(rep, 'height')) || 0;
			const bandwidth = Number(xmlAttr(rep, 'bandwidth')) || 0;
			if (
				!best ||
				height > (Number(xmlAttr(best, 'height')) || 0) ||
				(height === (Number(xmlAttr(best, 'height')) || 0) &&
					bandwidth > (Number(xmlAttr(best, 'bandwidth')) || 0))
			) {
				best = rep;
				bestSet = set;
			}
		}
	}
	if (!best) {
		throw new UnsupportedManifestError('No representations in the manifest.', 'empty');
	}

	const id = xmlAttr(best, 'id');
	const repBaseMatch = /<BaseURL>([^<]+)<\/BaseURL>/i.exec(best);
	const repBase = repBaseMatch ? resolveUrl(base, repBaseMatch[1].trim()) : base;

	// SegmentTemplate may sit on the Representation or be inherited from the set.
	const tplFrag =
		tagBlocks(best, 'SegmentTemplate')[0] || tagBlocks(bestSet, 'SegmentTemplate')[0];

	if (tplFrag) {
		const initTpl = xmlAttr(tplFrag, 'initialization');
		const mediaTpl = xmlAttr(tplFrag, 'media');
		const startNumber = Number(xmlAttr(tplFrag, 'startNumber')) || 1;

		const initUrl = initTpl
			? resolveUrl(repBase, fillTemplate(initTpl, { id, number: startNumber }))
			: null;

		const segments = [];

		// Explicit timeline: one entry per S element, with r = extra repeats.
		const timeline = tagBlocks(tplFrag, 'SegmentTimeline')[0];
		if (timeline) {
			let number = startNumber;
			let time = 0;
			for (const s of tagBlocks(timeline, 'S')) {
				const t = xmlAttr(s, 't');
				const d = Number(xmlAttr(s, 'd')) || 0;
				const r = Number(xmlAttr(s, 'r')) || 0;
				if (t != null) time = Number(t) || 0;
				for (let i = 0; i <= r; i += 1) {
					segments.push(
						resolveUrl(repBase, fillTemplate(mediaTpl, { id, number, time })),
					);
					number += 1;
					time += d;
				}
			}
		} else {
			// No timeline: derive the count from duration / segment duration.
			const segDur = Number(xmlAttr(tplFrag, 'duration')) || 0;
			const timescale = Number(xmlAttr(tplFrag, 'timescale')) || 1;
			const total = mpdDurationSec(text);
			const count =
				segDur > 0 && total > 0 ? Math.ceil(total / (segDur / timescale)) : 0;
			for (let i = 0; i < count; i += 1) {
				segments.push(
					resolveUrl(
						repBase,
						fillTemplate(mediaTpl, { id, number: startNumber + i, time: i * segDur }),
					),
				);
			}
		}

		return { initUrl, segments, height: Number(xmlAttr(best, 'height')) || null };
	}

	// SegmentList: segments are enumerated directly.
	const listFrag =
		tagBlocks(best, 'SegmentList')[0] || tagBlocks(bestSet, 'SegmentList')[0];
	if (listFrag) {
		const initFrag = tagBlocks(listFrag, 'Initialization')[0];
		const initSrc = initFrag ? xmlAttr(initFrag, 'sourceURL') : null;
		const segments = tagBlocks(listFrag, 'SegmentURL')
			.map((s) => xmlAttr(s, 'media'))
			.filter(Boolean)
			.map((u) => resolveUrl(repBase, u));

		return {
			initUrl: initSrc ? resolveUrl(repBase, initSrc) : null,
			segments,
			height: Number(xmlAttr(best, 'height')) || null,
		};
	}

	// A bare BaseURL with no segment info is a plain progressive file — the
	// normal ranged downloader handles that far better than we would.
	throw new UnsupportedManifestError(
		'Manifest has no segment list.',
		'parse',
	);
}

/** `PT1M30.5S` → 90.5 */
export function mpdDurationSec(xml) {
	const m = /mediaPresentationDuration="([^"]+)"/i.exec(String(xml));
	if (!m) return 0;
	const d = /P(?:([\d.]+)Y)?(?:([\d.]+)M)?(?:([\d.]+)D)?(?:T(?:([\d.]+)H)?(?:([\d.]+)M)?(?:([\d.]+)S)?)?/i.exec(
		m[1],
	);
	if (!d) return 0;
	return (
		(Number(d[3]) || 0) * 86400 +
		(Number(d[4]) || 0) * 3600 +
		(Number(d[5]) || 0) * 60 +
		(Number(d[6]) || 0)
	);
}

// ===========================================================================
// Entry point
// ===========================================================================

/**
 * Turn a manifest url into an ordered list of urls to fetch and join.
 *
 * @param {string} manifestUrl
 * @param {(url:string) => Promise<string>} fetchText  how to read a manifest
 * @returns {Promise<{urls:string[], count:number, height:?number, kind:'hls'|'dash'}>}
 * @throws {UnsupportedManifestError} when it can't be assembled on-device
 */
export async function resolveManifest(manifestUrl, fetchText) {
	if (isDashUrl(manifestUrl)) {
		const xml = await fetchText(manifestUrl);
		const { initUrl, segments, height } = parseDash(xml, manifestUrl);
		if (!segments.length) {
			throw new UnsupportedManifestError('No segments in the manifest.', 'empty');
		}
		return {
			urls: initUrl ? [initUrl, ...segments] : segments,
			count: segments.length,
			height,
			kind: 'dash',
		};
	}

	let text = await fetchText(manifestUrl);
	let mediaUrl = manifestUrl;
	let height = null;

	if (isMasterPlaylist(text)) {
		const variants = parseHlsMaster(text, manifestUrl);
		if (!variants.length) {
			throw new UnsupportedManifestError('No variants in the playlist.', 'empty');
		}
		mediaUrl = variants[0].url;
		height = variants[0].height;
		text = await fetchText(mediaUrl);
	}

	const { initUrl, segments, isTs } = parseHlsMedia(text, mediaUrl);
	if (!segments.length) {
		throw new UnsupportedManifestError('No segments in the playlist.', 'empty');
	}
	if (isTs && !initUrl) {
		// Concatenated .ts is a valid stream but the gallery won't index it, and
		// remuxing to MP4 needs a native muxer we don't have.
		throw new UnsupportedManifestError(
			'This stream uses a format that needs conversion.',
			'transport-stream',
		);
	}

	return {
		urls: initUrl ? [initUrl, ...segments] : segments,
		count: segments.length,
		height,
		kind: 'hls',
	};
}
