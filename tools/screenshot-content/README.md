# Screenshot content

Generated placeholder footage for App Store screenshots. Owned outright,
no third party in frame.

## Why this exists

The library has to contain something before it can be screenshotted, and the
obvious source — actually saving a few reels — cannot be used. Those clips
show real people who never agreed to appear on a product page, and Apple
requires the developer to hold rights to everything in a screenshot. Saving
them to *test* the app is fine; publishing their faces in the listing is not.

So the screenshots are populated from clips generated here: abstract gradients
in the app's own palette, no people, no logos, nothing resembling anyone's
post. The UI shown is real and unmodified — only the content is staged, which
is ordinary practice and is what "sample data in screenshots" means.

## Regenerating

    python3 make.py        # frames -> mp4 -> per-clip pages
    scp *.mp4 *.png *.html root@HOST:/root/sabu-prod/nginx/www/site/stash-demo/

Served from https://usesabu.com/stash-demo/ — a gallery page plus one page per
clip. The per-clip pages exist because a save takes its name from the PAGE
title: pointing the app at the gallery five times produced five identical
"Stash — sample clips" rows, which reads as broken in a screenshot. One page
per clip gives "Sunrise Drive", "Night City" and so on.

A bare .mp4 URL does not work — iOS hands a direct media link to its own
fullscreen player, and the app's scanner never sees it. The clip has to be
embedded in a page.

## Clips

sunrise-drive · night-city · ocean-loop · forest-walk · desert-road
