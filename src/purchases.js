// ==========================================
// RevenueCat: entitlement state for the whole app.
//
// Why this ships in 1.0 even though nothing is on sale yet
// -------------------------------------------------------
// Apple requires the FIRST in-app purchase to be submitted with an app
// version. Everything after that - new products, price changes, which package
// the paywall offers, whether there is a paywall at all - is dashboard-side
// and needs no new binary. So the cost of leaving this out of 1.0 is not
// "configure it later", it is "ship another build and wait for review again".
//
// The shape that makes that true
// ------------------------------
// Nothing here assumes a product exists. `offering` is null until RevenueCat
// serves one, and every entry point into the paywall is gated on it. Launch
// with the offering switched off and the app is exactly what it is today:
// free, ad-supported, no purchase UI anywhere. Switch the offering on from the
// dashboard and the "Remove ads" row appears in Settings on next launch.
//
// That also means a misconfigured dashboard, an expired key or an App Store
// outage degrades to "no paywall" rather than to a dead button - which is the
// failure App Review actually rejects for (2.1).
// ==========================================
import React, {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { Platform } from 'react-native';
import Purchases, { LOG_LEVEL } from 'react-native-purchases';

import { REVENUECAT_KEY, PRO_ENTITLEMENT } from './constants';

/**
 * Offerings load asynchronously and can fail. Three states, never conflated:
 * a paywall that cannot tell "still loading" from "nothing to sell" is how you
 * end up showing a spinner forever or an empty sheet with a dead button.
 */
export const OFFERINGS = {
	LOADING: 'loading',
	READY: 'ready',
	/** Configured fine, but the dashboard is serving nothing. Not an error. */
	NONE: 'none',
	ERROR: 'error',
};

const ProContext = createContext({
	isPro: false,
	ready: false,
	offering: null,
	offeringsStatus: OFFERINGS.LOADING,
	refresh: async () => {},
});

/** True when the customer holds the entitlement that removes ads. */
function hasPro(customerInfo) {
	return !!customerInfo?.entitlements?.active?.[PRO_ENTITLEMENT];
}

/**
 * An offering is only usable if it actually contains something to buy. An
 * offering with zero packages is the same as no offering for our purposes,
 * and treating it as "ready" would render a paywall with no buttons.
 */
function usableOffering(offerings) {
	const current = offerings?.current;
	if (!current) return null;
	return current.availablePackages?.length ? current : null;
}

export function ProProvider({ children }) {
	const [isPro, setIsPro] = useState(false);
	const [ready, setReady] = useState(false);
	const [offering, setOffering] = useState(null);
	const [offeringsStatus, setOfferingsStatus] = useState(OFFERINGS.LOADING);
	const configured = useRef(false);

	const loadOfferings = useCallback(async () => {
		try {
			const found = usableOffering(await Purchases.getOfferings());
			setOffering(found);
			setOfferingsStatus(found ? OFFERINGS.READY : OFFERINGS.NONE);
		} catch (e) {
			// Network, or a project with no products attached yet. Either way
			// there is nothing to show, and the app stays free.
			console.log('Offerings unavailable:', e?.message || e);
			setOffering(null);
			setOfferingsStatus(OFFERINGS.ERROR);
		}
	}, []);

	const refresh = useCallback(async () => {
		if (!configured.current) return;
		try {
			setIsPro(hasPro(await Purchases.getCustomerInfo()));
		} catch (e) {
			// Leave the last known value alone. Flipping a paying customer back
			// to ads because one refresh failed is worse than a stale `true`.
			console.log('Customer info refresh failed:', e?.message || e);
		}
		await loadOfferings();
	}, [loadOfferings]);

	useEffect(() => {
		let listener = null;

		(async () => {
			// No key configured: the app is free and ad-supported, exactly as it
			// is today. This is the launch state, not an error path.
			if (!REVENUECAT_KEY) {
				setOfferingsStatus(OFFERINGS.NONE);
				setReady(true);
				return;
			}

			try {
				Purchases.setLogLevel(__DEV__ ? LOG_LEVEL.DEBUG : LOG_LEVEL.ERROR);
				await Purchases.configure({ apiKey: REVENUECAT_KEY });
				configured.current = true;

				listener = (info) => setIsPro(hasPro(info));
				Purchases.addCustomerInfoUpdateListener(listener);

				setIsPro(hasPro(await Purchases.getCustomerInfo()));
				await loadOfferings();
			} catch (e) {
				// A bad key or an SDK that failed to start must not take the app
				// down with it. Ads stay on, no paywall appears.
				console.log('Purchases unavailable:', e?.message || e);
				setOfferingsStatus(OFFERINGS.ERROR);
			} finally {
				setReady(true);
			}
		})();

		return () => {
			if (listener) Purchases.removeCustomerInfoUpdateListener(listener);
		};
	}, [loadOfferings]);

	const value = useMemo(
		() => ({ isPro, ready, offering, offeringsStatus, refresh }),
		[isPro, ready, offering, offeringsStatus, refresh],
	);

	return <ProContext.Provider value={value}>{children}</ProContext.Provider>;
}

/**
 * Entitlement state.
 *
 * `isPro` is false until proven otherwise, so every ad slot renders normally
 * while the SDK is still starting. The alternative - hiding ads until we know -
 * flashes an empty header on every cold start and loses the impression.
 */
export function usePro() {
	return useContext(ProContext);
}

/**
 * Should any purchase UI exist at all?
 *
 * False when the dashboard serves no offering, which is the launch state. The
 * whole point: monetization turns on without an app update, and turns off
 * again the same way if a product has to be pulled.
 */
export function usePaywallAvailable() {
	const { isPro, offering, offeringsStatus } = usePro();
	return !isPro && offeringsStatus === OFFERINGS.READY && !!offering;
}

/**
 * Buy a package.
 *
 * @returns {Promise<{ok: boolean, cancelled?: boolean, message?: string}>}
 *
 * Deliberately returns a result rather than throwing. A user cancelling is the
 * single most common outcome and it is not an error - treating it as one is
 * how you end up showing "Purchase failed" to someone who simply changed their
 * mind, which reviewers do notice.
 */
export async function purchasePackage(pkg) {
	try {
		const { customerInfo } = await Purchases.purchasePackage(pkg);
		if (hasPro(customerInfo)) return { ok: true };
		// Store took the money but the entitlement is not attached - almost
		// always a dashboard mapping error. Say so rather than failing silently.
		return {
			ok: false,
			message:
				'The purchase went through but the upgrade did not unlock. ' +
				'Try Restore Purchases, and contact us if it persists.',
		};
	} catch (e) {
		if (e?.userCancelled) return { ok: false, cancelled: true };
		return {
			ok: false,
			message: e?.message || 'The purchase could not be completed.',
		};
	}
}

/**
 * Restore.
 *
 * Required by App Review for any non-consumable or subscription: a customer on
 * a new device has to be able to get back what they paid for. The distinction
 * between "restored something" and "there was nothing to restore" matters -
 * PDFScan's 2.1(a) rejection was a restore path that failed without saying so.
 */
export async function restorePurchases() {
	try {
		const info = await Purchases.restorePurchases();
		return { ok: true, restored: hasPro(info) };
	} catch (e) {
		return {
			ok: false,
			message: e?.message || 'Could not reach the App Store to restore.',
		};
	}
}

/** Native platform label for the store-terms copy on the paywall. */
export const STORE_NAME = Platform.OS === 'ios' ? 'App Store' : 'Google Play';
