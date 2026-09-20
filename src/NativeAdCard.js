// ==========================================
// Native ad card.
//
// Styled to sit inside a list without pretending not to be an ad: same card
// shape as the rows around it, but with the "Ad" badge AdMob policy requires
// and a clearly-labelled call to action.
//
// Efficiency matters more here than anywhere else in the app. A naive
// implementation requests a new ad per row on every render, which burns
// impressions, hurts fill rate and can look like invalid traffic. So:
//
//   * one request per mounted slot, never per render
//   * ads are destroyed on unmount (they hold native memory)
//   * nothing renders until an ad actually loads — no empty placeholder
//     reserving space for something that may never arrive
// ==========================================
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Image, StyleSheet, Platform } from 'react-native';
import {
	NativeAd,
	NativeAdView,
	NativeAsset,
	NativeAssetType,
	NativeMediaView,
} from 'react-native-google-mobile-ads';

import { COLORS, NATIVE_AD_UNIT_ID, SCREENSHOT_MODE } from './constants';
import { adRequestOptions, adsReady } from './consent';
import { usePro } from './purchases';

/**
 * Load a single native ad for this slot.
 *
 * `key` lets a caller force a fresh ad (e.g. a different list position); it is
 * deliberately not tied to render count.
 */
/** Backoff between retries, in ms. Stops after the last one. */
export const AD_RETRY_DELAYS_MS = [4000, 15000, 45000];

function useNativeAd(enabled) {
	const [ad, setAd] = useState(null);
	const adRef = useRef(null);

	useEffect(() => {
		let cancelled = false;
		let timer = null;
		if (!enabled) return undefined;

		const request = (attempt) => {
			// Wait for initialize(). Consent has to resolve first, which makes
			// startup async — requesting before then simply fails and the card
			// renders nothing, which is what made this ad disappear.
			adsReady()
				.then(() =>
					NativeAd.createForAdRequest(NATIVE_AD_UNIT_ID, adRequestOptions()),
				)
				.then((loaded) => {
					if (cancelled) {
						// Arrived after unmount — release it rather than leaking native
						// memory for an ad nobody will see.
						try {
							loaded.destroy();
						} catch (e) {}
						return;
					}
					adRef.current = loaded;
					setAd(loaded);
				})
				.catch(() => {
					// No fill, no network, or a request that raced the SDK. A slot
					// that is meant to be permanently on screen cannot give up after
					// one attempt — that turns a momentary no-fill into a blank space
					// for the rest of the session. Back off so a genuinely
					// misconfigured unit doesn't spin.
					if (cancelled) return;
					const delay = AD_RETRY_DELAYS_MS[attempt];
					if (delay === undefined) return;
					timer = setTimeout(() => request(attempt + 1), delay);
				});
		};

		request(0);

		return () => {
			cancelled = true;
			if (timer) clearTimeout(timer);
			const current = adRef.current;
			adRef.current = null;
			if (current) {
				try {
					current.destroy();
				} catch (e) {}
			}
		};
	}, [enabled]);

	return ad;
}

/**
 * Large variant: a media image, full body text and a real CTA button.
 *
 * For places with room to give — the Progress screen is empty most of the time
 * because downloads finish in moments, so a compact row there wastes the space
 * and earns less than a format people actually look at.
 */
function LargeCard({ ad }) {

	return (
		<NativeAdView nativeAd={ad} style={styles.largeCard}>
			<View style={styles.largeInner}>
			<View style={styles.largeHeader}>
				{ad.icon?.url ? (
					<NativeAsset assetType={NativeAssetType.ICON}>
						<Image source={{ uri: ad.icon.url }} style={styles.largeIcon} />
					</NativeAsset>
				) : (
					<View style={[styles.largeIcon, styles.iconFallback]} />
				)}

				<View style={styles.largeHeaderText}>
					<View style={styles.headlineRow}>
						{/* AdMob policy: an ad must be identifiable as one. */}
						<View style={styles.adBadge}>
							<Text style={styles.adBadgeText}>Ad</Text>
						</View>
						{!!ad.advertiser && (
							<NativeAsset assetType={NativeAssetType.ADVERTISER}>
								<Text style={styles.advertiser} numberOfLines={1}>
									{ad.advertiser}
								</Text>
							</NativeAsset>
						)}
					</View>
					<NativeAsset assetType={NativeAssetType.HEADLINE}>
						<Text style={styles.largeHeadline} numberOfLines={2}>
							{ad.headline}
						</Text>
					</NativeAsset>
				</View>
			</View>

			{/*
				MediaView, not an <Image> under NativeAssetType.IMAGE.

				Rendering the creative by hand was the "1 implementation issue"
				AdMob's native ad validator reported on this screen. Two things
				came of it: video creatives could not play at all - a still frame
				is all an <Image> can ever show - and Google counts the slot as
				misimplemented, which suppresses fill.

				MediaView is the component the SDK draws into itself. It handles
				stills and video, reports viewability properly, and is what the
				validator looks for.
			*/}
			<NativeMediaView resizeMode='cover' style={styles.largeImage} />

			{!!ad.body && (
				<NativeAsset assetType={NativeAssetType.BODY}>
					<Text style={styles.largeBody} numberOfLines={3}>
						{ad.body}
					</Text>
				</NativeAsset>
			)}

			{!!ad.callToAction && (
				<NativeAsset assetType={NativeAssetType.CALL_TO_ACTION}>
					<View style={styles.largeCta}>
						<Text style={styles.largeCtaText} numberOfLines={1}>
							{ad.callToAction}
						</Text>
					</View>
				</NativeAsset>
			)}
			</View>
		</NativeAdView>
	);
}

/**
 * @param {object}  props
 * @param {boolean} [props.enabled]
 * @param {'compact'|'large'} [props.variant]
 */
export default function NativeAdCard({ enabled = true, variant = 'compact' }) {
	const { isPro } = usePro();
	// `enabled` feeds the hook rather than an early return, so a customer who
	// upgrades mid-session has the in-flight request cancelled and the loaded
	// ad destroyed, instead of keeping the last one on screen until remount.
	const ad = useNativeAd(enabled && !SCREENSHOT_MODE && !isPro);
	if (!ad) return null;

	if (variant === 'large') return <LargeCard ad={ad} />;

	return (
		<NativeAdView nativeAd={ad} style={styles.card}>
			<View style={styles.inner}>
			<View style={styles.row}>
				{ad.icon?.url ? (
					<NativeAsset assetType={NativeAssetType.ICON}>
						<Image source={{ uri: ad.icon.url }} style={styles.icon} />
					</NativeAsset>
				) : (
					<View style={[styles.icon, styles.iconFallback]} />
				)}

				<View style={styles.body}>
					<View style={styles.headlineRow}>
						{/* Required by AdMob policy: ads must be identifiable as ads. */}
						<View style={styles.adBadge}>
							<Text style={styles.adBadgeText}>Ad</Text>
						</View>
						<NativeAsset assetType={NativeAssetType.HEADLINE}>
							<Text style={styles.headline} numberOfLines={1}>
								{ad.headline}
							</Text>
						</NativeAsset>
					</View>

					{!!ad.body && (
						<NativeAsset assetType={NativeAssetType.BODY}>
							<Text style={styles.bodyText} numberOfLines={2}>
								{ad.body}
							</Text>
						</NativeAsset>
					)}
				</View>

				{!!ad.callToAction && (
					<NativeAsset assetType={NativeAssetType.CALL_TO_ACTION}>
						<Text style={styles.cta} numberOfLines={1}>
							{ad.callToAction}
						</Text>
					</NativeAsset>
				)}
			</View>
			</View>
		</NativeAdView>
	);
}

const styles = StyleSheet.create({
	/*
		AdMob's validator reported "Advertiser assets outside native ad view -
		all asset boundaries must be inside the native ad view".

		The padding used to sit on the NativeAdView itself. On iOS the SDK
		measures each registered asset's frame against the ad view's own bounds,
		and padding on that view shifts children into a coordinate space the
		check treats as outside it. The fix is to keep the NativeAdView a plain
		box - background, border, radius only - and put the padding on an inner
		wrapper, so every asset sits unambiguously within the view that owns it.
	*/
	card: {
		backgroundColor: COLORS.surface,
		borderRadius: 18,
		marginBottom: 12,
		borderWidth: 1,
		// A slightly different border keeps it visually distinct from a download
		// row, so nobody taps it thinking it is their file.
		borderColor: COLORS.surfaceHighlight,
	},
	inner: { padding: 14 },
	largeInner: { padding: 16 },
	row: { flexDirection: 'row', alignItems: 'center' },
	icon: { width: 42, height: 42, borderRadius: 10, backgroundColor: '#000' },
	iconFallback: { backgroundColor: COLORS.surfaceHighlight },
	body: { flex: 1, marginLeft: 12, marginRight: 10 },
	headlineRow: { flexDirection: 'row', alignItems: 'center' },
	adBadge: {
		backgroundColor: COLORS.tertiary,
		borderRadius: 4,
		paddingHorizontal: 5,
		paddingVertical: 1,
		marginRight: 8,
	},
	adBadgeText: {
		color: '#000',
		fontSize: 9,
		fontWeight: '900',
		letterSpacing: 0.5,
	},
	headline: {
		flex: 1,
		color: COLORS.textMain,
		fontSize: 13,
		fontWeight: '700',
	},
	bodyText: { color: COLORS.textDim, fontSize: 11, marginTop: 3, lineHeight: 15 },
	cta: {
		color: COLORS.primary,
		fontSize: 12,
		fontWeight: '800',
		paddingHorizontal: 12,
		paddingVertical: 8,
		borderRadius: 12,
		backgroundColor: COLORS.surfaceHighlight,
		overflow: Platform.OS === 'ios' ? 'hidden' : 'visible',
	},

	// ---- large variant ----
	largeCard: {
		backgroundColor: COLORS.surface,
		borderRadius: 20,
		marginBottom: 12,
		borderWidth: 1,
		borderColor: COLORS.surfaceHighlight,
	},
	largeHeader: { flexDirection: 'row', alignItems: 'center' },
	largeIcon: { width: 46, height: 46, borderRadius: 12, backgroundColor: '#000' },
	largeHeaderText: { flex: 1, marginLeft: 12 },
	advertiser: {
		color: COLORS.textDim,
		fontSize: 11,
		fontWeight: '600',
		flexShrink: 1,
	},
	largeHeadline: {
		color: COLORS.textMain,
		fontSize: 15,
		fontWeight: '800',
		marginTop: 3,
		lineHeight: 20,
	},
	largeImage: {
		width: '100%',
		// 1.91:1 is the aspect ratio Google serves native main images at, so this
		// avoids letterboxing or a crop that cuts the subject.
		aspectRatio: 1.91,
		borderRadius: 14,
		marginTop: 12,
		backgroundColor: COLORS.background,
	},
	largeBody: {
		color: COLORS.textDim,
		fontSize: 13,
		lineHeight: 18,
		marginTop: 10,
	},
	largeCta: {
		marginTop: 14,
		height: 46,
		borderRadius: 14,
		backgroundColor: COLORS.primaryContainer,
		justifyContent: 'center',
		alignItems: 'center',
	},
	largeCtaText: {
		color: '#fff',
		fontSize: 14,
		fontWeight: '800',
		letterSpacing: 0.3,
		paddingHorizontal: 16,
	},
});
