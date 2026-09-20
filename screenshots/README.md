# App Store screenshots

`ios/6.9-inch/` — 1320 × 2868, the iPhone 17 Pro Max frame. App Store Connect
scales this size down to every smaller iPhone class, so it is the only set that
has to exist.

## How to retake them

1. Set `SCREENSHOT_MODE` in `src/constants.js` to `__DEV__ && true`.
2. Run the app on an iPhone 17 Pro Max simulator, `xcrun simctl io <udid> screenshot`.
3. Set the flag back to `false` before committing.

The flag hides two things, for the same reason:

**Ad slots.** A screenshot should show the app, not whoever won the auction
while the shutter was open. In a debug build that is a Google test creative —
which for this app has served one advertising *YouTube* — and in a release
build it is an unpredictable third party whose branding we have no licence to
put in our own listing.

**The "Works with" strip.** Screenshots are metadata. Every generic saver still
on the store keeps platform names out of theirs: naming the sites you pull from
is what turns a neutral browser into a 5.2.3 exhibit. The strip stays in the
shipped app, where it is a shortcut list rather than a marketing claim.

## The set, in listing order

| # | File | What it has to prove |
|---|------|----------------------|
| 1 | `01-browse.png`  | What the app is: a browser with an address bar. |
| 2 | `02-detect.png`  | The mechanic — a page open, media found, badge on the button. |
| 3 | `03-rights.png`  | **The 5.2.3 answer.** Rights box unticked, Download disabled, reason shown. |
| 4 | `04-library.png` | Saved files, playable offline. |
| 5 | `05-actions.png` | Play / Share / Remove — the user owns what they saved. |
| 6 | `06-player.png`  | Offline playback, no network. |

Shot 3 is the one a reviewer is looking for, and it is deliberately early.

## Content

The clips are generated placeholder footage from `tools/screenshot-content/`,
owned outright — no third-party video, no faces, no logos. Served from
`https://usesabu.com/stash-demo/`, one HTML page per clip (a bare `.mp4` URL
opens the iOS fullscreen player and the scanner never sees it; and a save takes
the *page* title, so one page per clip is what gives each row its own name).
