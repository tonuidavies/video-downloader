# App Store listing — Stash

Written against the rejection history on this account. Two rules drive every
choice below:

* **Guideline 2.3.10** — no third-party platform named anywhere in metadata.
  TV Remote was rejected for the word "Android" in a *description*, on an app
  that controls Android TVs. Platform names live in the app, never in the
  listing.
* **Guideline 5.2.3** — the listing describes a browser that saves files. That
  is what the app is. Leading with "downloader" tells a reviewer which
  guideline to open before they have seen a screen.

## Name (30 max)

```
Stash: Video & Media Saver
```

26 of 30. "Saver", not "downloader" — the whole surviving shelf reads that way:
Float is "Float: Video Saver", Readdle's is "Documents – File Manager".

Home-screen name is `Stash` (app.json). Short/long pairing, same relationship
PDFScan already carries through 2.3.8.

## Subtitle (30 max)

```
Save Clips, Watch Offline
```

25 of 30. No token repeated from the name — Apple indexes name, subtitle and
keywords jointly within a locale, so a duplicate is a wasted character.

## Keywords (100 max)

```
story,reels,repost,downloader,browser,library,manager,gallery,player,private,keeper,social,link
```

94 of 100. Nothing here repeats a name or subtitle token.

Measured before choosing (median ratings of the top ten, US store):

| term | median | read |
| --- | --- | --- |
| status saver | 189 | wide open, but the feature is impossible on iOS |
| story saver | 579 | winnable, and the app genuinely does this |
| media saver | 579 | winnable |
| save reels | 2,710 | hard |
| video saver | 3,014 | hard |
| video downloader | 9,653 | Float sits at #1 |
| offline media | 32,124 | saturated |

`downloader` is in keywords and nowhere else. It is the term people actually
type, it is generic rather than a trademark, and keywords are not the field
reviewers read first — the name is.

## Promotional text (170 max)

```
Paste a link, keep the clip. Stash saves what you have the right to save, plays
it offline, and keeps it in your own library — no account, nothing uploaded.
```

## Description (4000 max)

```
Stash is a browser with a library attached. Open a page, and anything you have
the right to keep is one tap from your own collection — then it plays offline,
whether you have signal or not.

WHAT IT DOES

• Built-in browser — open a link, or paste one from your clipboard
• Save what you are entitled to save, at the quality you choose
• Plays offline, full screen, with picture-in-picture
• Your own library: rename, sort, delete, export to Photos
• Convert a clip to audio when you only need the sound
• Works on your device — nothing is uploaded to us

YOUR LIBRARY, ON YOUR DEVICE

Saved files live in app storage on your phone. There is no account, no sync and
no upload. Delete an item, or the app, and it is gone.

BEFORE YOU SAVE

Stash asks you to confirm you have the right to download a file before the save
button does anything, and it asks once more the first time you open the app.
That is not decoration. You are responsible for respecting the terms of the
sites you visit and the rights of whoever made what you are saving.

Stash does not host content, does not index it, and cannot help you find it. It
saves what you already have the right to keep.

FREE, WITH ADS — OR REMOVE THEM

Stash is free and paid for by advertising. Every feature above is free and stays
free; the only thing you can buy is the removal of the ads. Ads never sit over
the controls and never interrupt a transfer. Where consent rules apply you are
asked first, and you can change your answer at any time in Settings.

REMOVE ADS

• Monthly — $1.00 per month
• Six months — $3.00 every six months
• Yearly — $5.00 per year
• Lifetime — $8.00, one payment, no renewal

Payment is charged to your Apple Account at confirmation of purchase.
Subscriptions renew automatically unless auto-renew is turned off at least 24
hours before the end of the current period, and your account is charged for
renewal within 24 hours of the end of that period. You can manage your
subscription and turn off auto-renew in your Apple Account settings after
purchase. The Lifetime option is a one-time purchase and does not renew.

PRIVACY

Stash does not track you. It does not ask for the advertising identifier, links
no data to you across other companies' apps or websites, and shares nothing
with data brokers.

Privacy Policy: https://usesabu.com/stash-privacy
Terms of Use (EULA): https://www.apple.com/legal/internet-services/itunes/dev/stdeula/
```

Guideline 3.1.2 wants four things about a subscription visible *in the
description*, not only on the paywall: title, length, price, and links to both
the privacy policy and the Terms of Use. Apple's check for the EULA link is
automated and has already rejected two apps on this account. The block above
carries all four, and names the Lifetime option as non-renewing so the renewal
sentence cannot be read as applying to it.

## What must NOT appear

No platform name — not TikTok, Instagram, Facebook, X, Twitter, Reddit,
Pinterest, Threads, Vimeo, YouTube — in name, subtitle, keywords, description,
promotional text or screenshots. In-app is fine; metadata is where 2.3.10 lives.

YouTube is additionally blocked in code (`isYouTube()` in `src/utils.js`), and
that block must never become a remote-config flag. A build that behaves
differently for reviewers than for users is Guideline 2.3.1, and that is the
finding that ends developer accounts rather than listings.

## Support / privacy URLs

```
Privacy Policy   https://usesabu.com/stash-privacy
Support          https://usesabu.com/support
```

Hosted on a domain the account controls, deliberately. A privacy policy on a
third-party page that later flips to private breaks the App Store link with no
warning.
