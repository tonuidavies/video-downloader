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

Four tiers, all granting the same `pro` entitlement, all US base prices:

| Tier | Product ID suffix | Price | Package |
| --- | --- | --- | --- |
| Monthly | `.pro.monthly` | $1.00 / month | `$rc_monthly` |
| Six months | `.pro.sixmonth` | $3.00 / 6 months | `$rc_six_month` |
| Yearly | `.pro.yearly` | $5.00 / year | `$rc_annual` |
| Lifetime | `.pro.lifetime` | $8.00 one-time | `$rc_lifetime` |

The three subscriptions sit in one group (`Stash Premium`, 22398860) at levels
1-3, so a customer can move between them and only ever holds one.

Nothing in the app knows these prices, durations or identifiers. `Paywall.js`
reads type, price and billing period off each package, so re-pricing, adding a
weekly tier or dropping one is a dashboard change. The 3.1.2 renewal
disclosure renders itself because a subscription is present in the offering.

A note on the ladder, recorded because it is unusual and deliberate: lifetime
at $8 is 1.6x the yearly and eight months of monthly. At that ratio lifetime is
the rational choice for almost everyone and the subscriptions function largely
as anchors. If recurring revenue is ever meant to be the engine, lifetime
normally sits at 3-5x the annual. Prices change in ASC with no app update.

## Wiring

| Piece | Value |
| --- | --- |
| App Store app | `6814085223` (Stash: Video & Media Saver) |
| Non-consumable | `6814085448` — "Remove Ads", 175 regions |
| Subscription group | `Stash Premium` — `22398860` |
| Subscriptions | Yearly `6814093745`, Six months `6814094309`, Monthly `6814095123` |
| RevenueCat project | `6fff2e17` |
| RevenueCat app | `app3f69fef658`, bundle `com.socials.videodownloader` |
| Entitlement | `pro` (display: Ad-free) |
| Offering | `default`, marked current, four packages (monthly, six-month, annual, lifetime) |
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

* Every product must be attached to the 1.0 submission — **Add for Review** on
  the non-consumable and on the subscription group, then include them in the
  version submission so they are reviewed together. Apple states the rule on
  both pages: the first in-app purchase, and the first subscription group, each
  have to go with a new app version.
* The description in `store-listing.md` now carries the 3.1.2 block (title,
  length, price, privacy and EULA links). It must go up with the version.
* Android has no key and no store. `RC_KEYS.android` is empty, which means no
  paywall on Android. That is correct until there is somewhere to sell.
