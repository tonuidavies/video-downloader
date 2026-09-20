# Monetization

## Why any of this is in 1.0

App Store Connect says it on the in-app purchase page itself:

> Your first in-app purchase must be submitted with a new app version.

So shipping without one does not defer the decision, it defers it *by a
build*. Adding a paywall later would mean a new binary and another trip
through review — on an app whose first submission already carries 5.2.3 risk.

With one product in 1.0, everything after it is dashboard-side: new products,
price changes, which package the paywall offers, and whether a paywall appears
at all.

## What ships

**One non-consumable: `com.socials.videodownloader.pro.lifetime`, $4.99 US.**

Not a subscription, deliberately. A subscription would add the 3.1.2 renewal
disclosures and the EULA-link-in-description requirement — the one that has
already cost two submissions on this account — to a first submission that does
not need the extra surface. It buys nothing that cannot be added later, because
the first-IAP rule is satisfied the moment *any* product ships.

`Paywall.js` reads package type, price and billing period off the package, so
adding a monthly tier later is a dashboard change, not a code change. The
renewal disclosure renders itself as soon as a subscription is in the offering.

Price is set per-region in ASC and changes without an app update.

## Wiring

| Piece | Value |
| --- | --- |
| App Store app | `6814085223` (Stash: Video & Media Saver) |
| IAP | `6814085448` — "Remove Ads", non-consumable, 175 regions |
| RevenueCat project | `6fff2e17` |
| RevenueCat app | `app3f69fef658`, bundle `com.socials.videodownloader` |
| Entitlement | `pro` (display: Ad-free) |
| Offering | `default`, marked current, one `$rc_lifetime` package |
| SDK key | `appl_…` public key, in `src/constants.js` |

The IAP and ASC API keys are the team's existing ones, already used by PDFScan
and WiFi Remote — no new `.p8` was uploaded. There is no secret API key on this
project and none is needed: the client only ever uses the public key.

## The off switch

`usePaywallAvailable()` is false unless RevenueCat serves an offering whose
`availablePackages` is non-empty. Every entry point is gated on it.

That makes the launch state safe by construction. The product sits at "Missing
Metadata" until Apple approves it, so StoreKit returns nothing for it, so
`availablePackages` is empty, so the Settings row does not render and the
paywall refuses to open. The app is free and ad-supported exactly as it is
today.

When Apple approves the IAP, the package resolves and the row appears on the
next launch. Nothing needs to be shipped for that to happen — and pulling the
offering turns it off again the same way.

## Still to do

* IAP must be attached to the 1.0 submission — **Add for Review** on the IAP,
  then include it in the version submission so they are reviewed together.
* Android has no key and no store. `RC_KEYS.android` is empty, which means no
  paywall on Android. That is correct until there is somewhere to sell.
