# Video Downloader — project structure

Drop `App.js` at your project root (replacing the old one) and the `src/` folder
alongside it. Your existing `assets/icon.png` is reused as the in-app logo — no
change needed.

```
App.js                 Root: providers, tabs, shared state, player + settings hosts
src/
  constants.js         Theme (COLORS), layout, backend + ad config, disclaimer
  utils.js             Pure helpers: buildFormats (TikTok HD-only), sizes, url checks
  storage.js           Crash-safe AsyncStorage wrapper (consent, gallery, server, recent)
  api.js               extractMedia() — the backend call
  ads.js               useInterstitialGate() — interstitial every 2nd download
  toast.js             Cross-platform toast
  ui.js                Thumb (image fallback), Logo (glowing icon ring), AnchoredBanner
  ConsentGate.js       First-run rights/consent screen
  HomeScreen.js        Paste → fetch → acknowledge rights → save
  LibraryScreen.js     Gallery grid + filters + in-feed banners
  SettingsSheet.js     Backend host/port + legal
  PlayerModal.js       expo-video full-screen player
```

## What changed from the old single-file app

- **Renamed to "Video Downloader"** everywhere (brand, album name, consent).
- **No Google landing.** The Browse tab opens on a centered launcher — the exact
  Neon input box in the middle of the screen, a clipboard prompt ("open the link
  you copied?"), and a supported-platforms strip. Submitting or accepting a link
  opens the in-app **browser**, which loads the page and previews the video via
  the download button + bottom sheet, exactly as before. A home button returns
  to the launcher.
- **Per-download rights acknowledgment.** A checkbox ("I have the right to
  download this content") must be ticked before any quality button is active,
  in addition to the first-run consent gate.
- **TikTok shows a single HD option** (prefers the no-watermark file).
- **Creative logo:** your app icon framed in a glowing gradient ring.
- **Ads:** anchored bottom banner + in-feed library banners + interstitial on
  every 2nd download (balanced frequency).

## Reminders

- Native config lives in `app.json` (AdMob App ID via the RNGMA config plugin,
  cleartext for your HTTP backend) — the generated `android/` folder is
  disposable and rewritten on prebuild.
- Swap Google's test AdMob IDs for your real unit IDs (`src/constants.js`) and
  the real App ID (`app.json`) before publishing.
- Set a real `PRIVACY_POLICY_URL` in `src/constants.js`.
