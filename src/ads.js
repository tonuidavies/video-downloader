// ==========================================
// Interstitial ad gate (balanced frequency) as a reusable hook.
// ==========================================
import { useCallback, useEffect, useRef, useState } from 'react';
import { InterstitialAd, AdEventType } from 'react-native-google-mobile-ads';
import { INTERSTITIAL_AD_UNIT_ID, INTERSTITIAL_EVERY } from './constants';
import { adRequestOptions } from './consent';
import { usePro } from './purchases';

// Created lazily so it picks up the consent decision, which is resolved on
// launch. Building it at module load would bake in the pre-consent default.
let interstitial = null;
const getInterstitial = () => {
	if (!interstitial) {
		interstitial = InterstitialAd.createForAdRequest(
			INTERSTITIAL_AD_UNIT_ID,
			adRequestOptions(),
		);
	}
	return interstitial;
};

export function useInterstitialGate() {
	const { isPro } = usePro();
	const [loaded, setLoaded] = useState(false);
	const countRef = useRef(0);
	const pendingRef = useRef(null);

	useEffect(() => {
		// Initialisation now happens in consent.js, after the consent basis is
		// resolved. Calling it here as well would fire the first requests before
		// we know whether the user allows personalised ads.

		// A customer who removed ads should not cost us a request, and an
		// interstitial held in memory for someone who will never be shown one is
		// just native memory. Bail before anything is created.
		if (isPro) {
			setLoaded(false);
			return undefined;
		}

		const onLoaded = getInterstitial().addAdEventListener(AdEventType.LOADED, () =>
			setLoaded(true),
		);
		const onClosed = getInterstitial().addAdEventListener(AdEventType.CLOSED, () => {
			setLoaded(false);
			try {
				getInterstitial().load();
			} catch (e) {}
			const fn = pendingRef.current;
			pendingRef.current = null;
			if (fn) fn();
		});
		const onError = getInterstitial().addAdEventListener(AdEventType.ERROR, () =>
			setLoaded(false),
		);

		try {
			getInterstitial().load();
		} catch (e) {}

		return () => {
			onLoaded();
			onClosed();
			onError();
		};
	}, [isPro]);

	// Legacy: shows the ad BEFORE running the thunk (kept for compatibility).
	const gate = useCallback(
		(run) => {
			if (isPro) return run();
			countRef.current += 1;
			const due = loaded && countRef.current % INTERSTITIAL_EVERY === 0;
			if (due) {
				pendingRef.current = run;
				try {
					getInterstitial().show();
				} catch (e) {
					pendingRef.current = null;
					run();
				}
			} else {
				run();
			}
		},
		[loaded, isPro],
	);

	// Preferred: call this AFTER the download finishes. Fire-and-forget — it
	// shows the interstitial on every Nth successful download and never blocks
	// or delays anything, so the link is always fetched fresh first.
	// Returns whether an interstitial was actually put on screen, so a caller
	// can avoid stacking anything else on top of it - the review prompt does
	// exactly that.
	const maybeShowAd = useCallback(() => {
		if (isPro) return false;
		countRef.current += 1;
		if (loaded && countRef.current % INTERSTITIAL_EVERY === 0) {
			try {
				getInterstitial().show();
				return true;
			} catch (e) {}
		}
		return false;
	}, [loaded, isPro]);

	return { gate, maybeShowAd };
}
