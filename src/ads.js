// ==========================================
// Interstitial ad gate (balanced frequency) as a reusable hook.
// ==========================================
import { useCallback, useEffect, useRef, useState } from 'react';
import mobileAds, {
	InterstitialAd,
	AdEventType,
} from 'react-native-google-mobile-ads';
import { INTERSTITIAL_AD_UNIT_ID, INTERSTITIAL_EVERY } from './constants';

const interstitial = InterstitialAd.createForAdRequest(
	INTERSTITIAL_AD_UNIT_ID,
	{
		requestNonPersonalizedAdsOnly: true,
	},
);

export function useInterstitialGate() {
	const [loaded, setLoaded] = useState(false);
	const countRef = useRef(0);
	const pendingRef = useRef(null);

	useEffect(() => {
		try {
			mobileAds().initialize();
		} catch (e) {}

		const onLoaded = interstitial.addAdEventListener(AdEventType.LOADED, () =>
			setLoaded(true),
		);
		const onClosed = interstitial.addAdEventListener(AdEventType.CLOSED, () => {
			setLoaded(false);
			try {
				interstitial.load();
			} catch (e) {}
			const fn = pendingRef.current;
			pendingRef.current = null;
			if (fn) fn();
		});
		const onError = interstitial.addAdEventListener(AdEventType.ERROR, () =>
			setLoaded(false),
		);

		try {
			interstitial.load();
		} catch (e) {}

		return () => {
			onLoaded();
			onClosed();
			onError();
		};
	}, []);

	// Legacy: shows the ad BEFORE running the thunk (kept for compatibility).
	const gate = useCallback(
		(run) => {
			countRef.current += 1;
			const due = loaded && countRef.current % INTERSTITIAL_EVERY === 0;
			if (due) {
				pendingRef.current = run;
				try {
					interstitial.show();
				} catch (e) {
					pendingRef.current = null;
					run();
				}
			} else {
				run();
			}
		},
		[loaded],
	);

	// Preferred: call this AFTER the download finishes. Fire-and-forget — it
	// shows the interstitial on every Nth successful download and never blocks
	// or delays anything, so the link is always fetched fresh first.
	const maybeShowAd = useCallback(() => {
		countRef.current += 1;
		if (loaded && countRef.current % INTERSTITIAL_EVERY === 0) {
			try {
				interstitial.show();
			} catch (e) {}
		}
	}, [loaded]);

	return { gate, maybeShowAd };
}
