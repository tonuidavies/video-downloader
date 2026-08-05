# Tests

```bash
npm test          # ~16s
npm run test:watch
```

Node's built-in test runner. No Jest, no React renderer — these cover the logic
that can break silently, not the UI.

## Why these files exist

The download path fails *quietly*. A broken capture script doesn't crash, it
just makes every download fall back to the backend and get slower. A
misassembled file doesn't error, it plays for six seconds and then stops. Both
can ship. So the suite is aimed squarely at silent failure.

| File | Guards against |
| --- | --- |
| `capture.test.js` | Grabbing a DASH segment instead of the full file; leaking the API key or cookies to a CDN; dropping TikTok's extension-less urls. |
| `injected.test.js` | The injected script failing to parse (which silently disables all client-side capture). |
| `cookies.test.js` | Losing the WebView's real cookie jar — the HttpOnly session cookies that TikTok requires. |
| `simpleDownloader.test.js` | The default download path: stale files being appended to, truncated responses being saved. |
| `engineFallback.test.js` | The multi-client chain: falling back when one HTTP client gets an error body, and *not* falling back when the user cancels. |
| `structure.test.js` | Imports that no longer resolve, removed APIs creeping back, secrets drifting into the wrong request, path-less RNBU requests that buffer in memory. |
| `downloader.test.js` | Chunk-planning arithmetic and probe negotiation (parallel engine, currently off). |
| `engine.test.js` | Corrupt merged files. Runs real transfers against a fake ranged CDN and asserts the output is **byte-identical** (parallel engine, currently off). |
| `manifest.test.js` | HLS/DASH parsing: variant choice, segment order, refusing separate audio (currently off). |
| `segments.test.js` | Segment assembly writing in completion order rather than list order (currently off). |
| `bridge.test.js` | The in-page chunk protocol: ordering, backpressure, size cap (currently off). |

## Feature flags

Four download paths exist; three are off. Flags live in `src/constants.js`:

| Flag | State | Why |
| --- | --- | --- |
| `ENABLE_PARALLEL_ENGINE` | off | Fast, but ran the Java heap near Android's 256 MB cap alongside a live WebView. |
| `ENABLE_SEGMENT_STREAMS` | off | HLS/DASH assembly; unproven against real platform manifests. Switching it on broke Threads. Manifest platforms (FB, X, Pinterest, Threads) rely on the backend. |
| `ENABLE_WEBVIEW_BRIDGE` | off | Superseded — CORS blocks a cross-origin `fetch` to a media CDN. |

Their tests still run, so parked code can't rot silently.

## The scenarios that matter

`engine.test.js` reproduces CDN behaviour we've actually hit:

- **Writer overrun on pause.** `react-native-blob-util` rejects the JS promise
  synchronously and only *then* tells native to stop, so the file keeps growing
  after we've measured it. Resuming from the file's current size would write
  those bytes twice. The mock reproduces the gap deliberately.
- **A CDN that advertises `Accept-Ranges` then ignores `Range`.** Every chunk
  comes back holding a full copy. Assembling those produces garbage, so the
  engine must abandon the parallel plan and retry single-stream.
- **A CDN that serves a different window than requested.** Caught by validating
  `Content-Range` rather than trusting our own bookkeeping.

## Keeping the suite honest

A green run only means something if the tests would go red when the code breaks:

```bash
node tests/tools/mutation-check.js        # all 10, ~2 min
node tests/tools/mutation-check.js 0 4    # or in batches
```

This reintroduces each bug the suite was written to catch, one at a time, and
fails if the suite stays green. Every mutation is reverted in a `finally` block;
if it's interrupted, `git checkout src/` cleans up.

Add a mutation whenever you fix a bug here — that's the check that the new test
actually covers it.

## Helpers

- `helpers/loadEsm.js` — compiles the app's ESM/JSX sources for Node via the
  Babel that Expo already ships. Also defines `__DEV__` (Metro provides it;
  Node doesn't) as `false`, so tests see the release configuration.
- `helpers/mockBlobUtil.js` — in-memory filesystem plus a fake ranged CDN
  serving a deterministic byte pattern, so any misassembly is an exact mismatch.
  Its fidelity is in the failure modes, not the happy path.
- `helpers/nativeStubs.js` — stand-ins for `react-native` and the `expo-*`
  modules, which can't load off-device.
- `helpers/dom.js` — just enough DOM to run the injected capture script.

## Not covered

No simulation proves these; check them on a device before shipping:

- Real capture against live Instagram / TikTok / Facebook markup
- Actual parallel throughput
- Gallery writes and the media-permission flow
- WebView behaviour on tab switches
