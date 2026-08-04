// ==========================================
// In-memory stand-in for react-native-blob-util: a fake filesystem plus a fake
// ranged CDN, wired together the way the native module behaves on-device.
//
// The fidelity that matters is in the failure modes, because those are what the
// engine exists to survive:
//
//   * cancel() rejects the JS promise SYNCHRONOUSLY, then the "native writer"
//     keeps appending for a while. That gap is what corrupted merged files.
//   * unlink() on a directory throws if a child is still held open.
//   * A CDN may advertise Accept-Ranges and then answer 200 to a ranged GET.
// ==========================================

/** Deterministic body so any misassembly shows up as a byte mismatch. */
function makeOrigin(size) {
	const buf = Buffer.alloc(size);
	for (let i = 0; i < size; i += 1) buf[i] = (i * 7 + 13) & 0xff;
	return buf;
}

/**
 * @param {object} [opts]
 * @param {number} [opts.size]        bytes the fake CDN serves
 * @param {object} [opts.scenario]    see mutateScenario() below
 */
function createMockBlobUtil({ size = 5 * 1024 * 1024, scenario = {} } = {}) {
	const origin = makeOrigin(size);
	const files = new Map(); // path -> Buffer
	const openHandles = new Set(); // paths a "native writer" still owns
	let sc = { ...scenario };
	const requests = []; // every request issued, for assertions

	// Peak simultaneously-open requests. Each one is an HTTP/2 stream with its
	// own receive buffer on-device, so this number bounds heap usage.
	let openRequests = 0;
	let peakConcurrent = 0;

	// ---- filesystem -------------------------------------------------------
	const childrenOf = (p) =>
		[...files.keys()].filter((k) => k.startsWith(`${p}/`));

	const fs = {
		dirs: { CacheDir: '/cache', DocumentDir: '/docs' },

		exists: async (p) => files.has(p) || childrenOf(p).length > 0,

		stat: async (p) => {
			if (!files.has(p)) throw new Error(`ENOENT: ${p}`);
			return { size: files.get(p).length, filename: p.split('/').pop() };
		},

		mkdir: async (p) => {
			if (files.has(p)) throw new Error(`EEXIST: ${p}`);
		},

		createFile: async (p) => {
			files.set(p, Buffer.alloc(0));
		},

		readFile: async (p, encoding = 'utf8') => {
			if (!files.has(p)) throw new Error(`ENOENT: ${p}`);
			const buf = files.get(p);
			return encoding === 'base64' ? buf.toString('base64') : buf.toString('utf8');
		},

		unlink: async (p) => {
			if (files.has(p)) {
				if (openHandles.has(p)) throw new Error(`EBUSY: ${p}`);
				files.delete(p);
				return;
			}
			const kids = childrenOf(p);
			if (!kids.length) throw new Error(`ENOENT: ${p}`);
			// Android deletes recursively and throws if any child delete fails.
			const held = kids.find((k) => openHandles.has(k));
			if (held) throw new Error(`EBUSY: ${held}`);
			kids.forEach((k) => files.delete(k));
		},

		slice: async (src, dest, start, end) => {
			if (!files.has(src)) throw new Error(`ENOENT: ${src}`);
			files.set(dest, Buffer.from(files.get(src).subarray(start, end)));
			return dest;
		},

		appendFile: async (dest, data, encoding = 'utf8') => {
			const prev = files.get(dest) || Buffer.alloc(0);
			let add;

			if (encoding === 'uri') {
				// Native file-to-file copy: `data` is a source path.
				if (!files.has(data)) throw new Error(`ENOENT: ${data}`);
				add = files.get(data);
			} else if (encoding === 'base64') {
				// What the WebView bridge uses — `data` is the payload itself.
				add = Buffer.from(String(data), 'base64');
			} else {
				add = Buffer.from(String(data), 'utf8');
			}

			files.set(dest, Buffer.concat([prev, add]));
			return add.length;
		},
	};

	// ---- network ----------------------------------------------------------
	function makeTask(destPath, method, url, headers) {
		// Per-url bodies, for segment/manifest tests where each request returns
		// something different rather than a slice of one origin file.
		if (sc.bodies) {
			const key = Object.keys(sc.bodies).find((k) => String(url).includes(k));
			if (key != null) {
				const body = Buffer.isBuffer(sc.bodies[key])
					? sc.bodies[key]
					: Buffer.from(String(sc.bodies[key]), 'utf8');

				requests.push({ method, headers: { ...headers }, url, start: 0, end: body.length - 1 });
				openRequests += 1;
				peakConcurrent = Math.max(peakConcurrent, openRequests);

				const p = new Promise((resolve) => {
					// Async so a worker pool genuinely overlaps.
					setTimeout(() => {
						files.set(destPath, Buffer.from(body));
						openRequests -= 1;
						resolve({
							info: () => ({
								status: 200,
								headers: { 'Content-Length': String(body.length) },
							}),
							path: () => destPath,
							flush: () => {},
						});
					}, 5);
				});
				p.progress = () => p;
				p.cancel = () => p;
				return p;
			}
		}

		const range = /bytes=(\d+)-(\d+)?/.exec(headers.Range || '');
		const wantsRange = !!range;
		const start = wantsRange ? Number(range[1]) : 0;
		const end =
			wantsRange && range[2] != null ? Number(range[2]) : origin.length - 1;

		requests.push({ method, headers: { ...headers }, start, end });

		// The CDN may ignore Range entirely and serve the whole file.
		const served = wantsRange && !sc.ignoreRange;
		const body = served
			? origin.subarray(start, end + 1)
			: origin.subarray(0, origin.length);
		const status = served ? 206 : 200;

		const respHeaders = { 'Content-Length': String(body.length) };
		if (served) {
			respHeaders['Content-Range'] = `bytes ${start}-${end}/${origin.length}`;
		}
		if (sc.shiftContentRange && served) {
			respHeaders['Content-Range'] =
				`bytes ${start + sc.shiftContentRange}-${end}/${origin.length}`;
		}

		if (method === 'HEAD') {
			const hh = { 'Content-Length': String(origin.length) };
			if (!sc.noRanges) hh['Accept-Ranges'] = 'bytes';
			const p = sc.noHead
				? Promise.reject(new Error('HEAD not allowed'))
				: Promise.resolve({
						info: () => ({ status: 200, headers: hh }),
						flush: () => {},
						path: () => destPath,
					});
			p.progress = () => p;
			p.cancel = () => p;
			return p;
		}

		let progressCb = null;
		let cancelled = false;
		let written = 0;
		let resolveP;
		let rejectP;

		const promise = new Promise((res, rej) => {
			resolveP = res;
			rejectP = rej;
		});

		files.set(destPath, Buffer.alloc(0));
		openHandles.add(destPath);

		openRequests += 1;
		peakConcurrent = Math.max(peakConcurrent, openRequests);
		let counted = true;
		const closeRequest = () => {
			if (counted) {
				counted = false;
				openRequests -= 1;
			}
		};

		const chunkStep = Math.max(1, Math.ceil(body.length / 8));

		// A CDN that closes the connection part-way through. blob-util requires
		// bytesDownloaded === contentLength exactly, so a short body rejects with
		// "Download interrupted." — the file keeps whatever already landed.
		const truncateAfter =
			sc.truncateAfterFraction != null
				? Math.floor(body.length * sc.truncateAfterFraction)
				: null;
		let truncationsLeft = sc.truncateTimes != null ? sc.truncateTimes : 0;

		const step = () => {
			if (cancelled) return;
			written = Math.min(written + chunkStep, body.length);
			files.set(destPath, Buffer.from(body.subarray(0, written)));
			if (progressCb) progressCb(String(written), String(body.length));

			if (truncateAfter != null && truncationsLeft > 0 && written >= truncateAfter) {
				truncationsLeft -= 1;
				sc.truncateTimes = truncationsLeft;
				openHandles.delete(destPath);
				closeRequest();
				rejectP(
					new Error(
						'ReactNativeBlobUtil request error: Download interrupted.',
					),
				);
				return;
			}

			if (written >= body.length) {
				openHandles.delete(destPath);
				closeRequest();
				resolveP({
					info: () => ({ status, headers: respHeaders }),
					path: () => destPath,
					flush: () => {},
				});
			} else {
				setTimeout(step, 5);
			}
		};
		setTimeout(step, 5);

		promise.progress = (_o, cb) => {
			progressCb = cb;
			return promise;
		};

		promise.cancel = () => {
			cancelled = true;
			closeRequest();
			// Synchronous rejection, exactly like the real module.
			const err = new Error('canceled');
			err.name = 'CanceledFetchError';
			rejectP(err);

			// …and the native writer carries on for a bit afterwards.
			const overrun = sc.overrunBytes || 0;
			if (overrun > 0) {
				setTimeout(() => {
					const extra = Math.min(overrun, body.length - written);
					if (extra > 0) {
						written += extra;
						files.set(destPath, Buffer.from(body.subarray(0, written)));
					}
					openHandles.delete(destPath);
				}, sc.overrunDelayMs != null ? sc.overrunDelayMs : 400);
			} else {
				openHandles.delete(destPath);
			}
			return promise;
		};

		return promise;
	}

	const blobUtil = {
		fs,
		config: (cfg) => ({
			fetch: (method, url, headers) =>
				makeTask(cfg.path, method, url, headers || {}),
		}),
	};

	return {
		blobUtil,
		origin,
		files,
		requests,
		/** Peak simultaneously-open requests seen so far. */
		peakConcurrent: () => peakConcurrent,
		/** Change the failure scenario mid-test. */
		mutateScenario(next) {
			sc = { ...sc, ...next };
		},
		read: (p) => files.get(p),
		reset() {
			files.clear();
			openHandles.clear();
			requests.length = 0;
			openRequests = 0;
			peakConcurrent = 0;
		},
	};
}

module.exports = { createMockBlobUtil, makeOrigin };
