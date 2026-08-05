// ==========================================
// Rewarded ads.
//
// The only ad format that is genuinely opt-in: the user chooses to watch, and
// gets something for it. That makes it both the best-paying inventory and the
// one least likely to cost a retained user — but only while it stays rare and
// the offer is additive.
//
// So the rules are deliberately strict:
//
//   * Never gate existing functionality. Downloads work the same whether or
//     not the ad is watched; the reward adds speed, it does not restore
//     something taken away.
//   * Offer at most once per cooldown, and only after the user has already
//     completed several downloads — someone still deciding whether they like
//     the app should never see one.
//   * Always dismissible, never blocking.
// ==========================================
import { useCallback, useEffect, useRef, useState } from 'react';
import {
	RewardedAd,
	RewardedAdEventType,
	AdEventType,
} from 'react-native-google-mobile-ads';

import { REWARDED_AD_UNIT_ID } from './constants';
import { adRequestOptions, adsReady } from './consent';

/** How long the reward lasts once earned. */
export const REWARD_DURATION_MS = 60 * 60 * 1000; // 1 hour

/** Don't offer again for this long after it is shown or dismissed. */
export const REWARD_COOLDOWN_MS = 6 * 60 * 60 * 1000; // 6 hours

/**
 * Downloads a user must have completed before the offer can appear.
 *
 * Someone on their first or second download is still deciding whether they
 * like the app. Asking them to watch an ad is the wrong moment.
 */
export const REWARD_MIN_DOWNLOADS = 3;

/**
 * Should the offer be shown right now?
 *
 * Pure so it can be reasoned about and tested without the SDK.
 *
 * @param {object} state
 * @param {number} state.completedDownloads
 * @param {number} [state.lastOfferedAt] epoch ms
 * @param {number} [state.rewardUntil]    epoch ms the current reward expires
 * @param {number} [state.now]
 */
export function shouldOfferReward({
	completedDownloads = 0,
	lastOfferedAt = 0,
	rewardUntil = 0,
	now = Date.now(),
} = {}) {
	// Already has the benefit — offering again would be nagging for nothing.
	if (rewardUntil > now) return false;
	if (completedDownloads < REWARD_MIN_DOWNLOADS) return false;
	if (now - lastOfferedAt < REWARD_COOLDOWN_MS) return false;
	return true;
}

export const rewardIsActive = (rewardUntil = 0, now = Date.now()) =>
	rewardUntil > now;

/**
 * Load and present a rewarded ad.
 *
 * @returns {{ load: function, show: function, loaded: boolean }}
 */
export function useRewardedAd() {
	const [loaded, setLoaded] = useState(false);
	const adRef = useRef(null);
	const earnedRef = useRef(false);
	const onDoneRef = useRef(null);

	const load = useCallback(() => {
		if (adRef.current) return;
		// Same readiness gate as the native card — a rewarded ad requested
		// before initialize() never loads, so the offer would never appear.
		adsReady().then(() => {
		try {
			const ad = RewardedAd.createForAdRequest(
				REWARDED_AD_UNIT_ID,
				adRequestOptions(),
			);
			adRef.current = ad;

			ad.addAdEventListener(RewardedAdEventType.LOADED, () => setLoaded(true));
			ad.addAdEventListener(RewardedAdEventType.EARNED_REWARD, () => {
				earnedRef.current = true;
			});
			ad.addAdEventListener(AdEventType.CLOSED, () => {
				const earned = earnedRef.current;
				earnedRef.current = false;
				setLoaded(false);
				adRef.current = null;
				// Report the outcome only after the ad is gone, so the UI doesn't
				// update behind it.
				const cb = onDoneRef.current;
				onDoneRef.current = null;
				if (cb) cb(earned);
			});
			ad.addAdEventListener(AdEventType.ERROR, () => {
				setLoaded(false);
				adRef.current = null;
				const cb = onDoneRef.current;
				onDoneRef.current = null;
				if (cb) cb(false);
			});

			ad.load();
		} catch (e) {
			adRef.current = null;
		}
		});
	}, []);

	useEffect(() => {
		load();
	}, [load]);

	/**
	 * @param {(earned:boolean) => void} onDone always called exactly once, so
	 *        the caller never has to guess whether the ad appeared.
	 */
	const show = useCallback((onDone) => {
		onDoneRef.current = onDone;
		const ad = adRef.current;
		if (!ad || !loaded) {
			onDoneRef.current = null;
			onDone(false);
			return;
		}
		try {
			ad.show();
		} catch (e) {
			onDoneRef.current = null;
			onDone(false);
		}
	}, [loaded]);

	return { load, show, loaded };
}
