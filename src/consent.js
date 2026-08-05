// ==========================================
// Ad consent (Google UMP).
//
// Every ad request in this app was hardcoded to
// `requestNonPersonalizedAdsOnly: true`, with no consent form anywhere. That is
// the safe default, and it is also the expensive one: untargeted ads pay
// substantially less, and outside the EEA/UK/Switzerland consent is not
// required at all — so the app was giving up the premium worldwide to satisfy a
// rule that applies to a subset of users.
//
// UMP asks Google which rules apply to this user's region, shows a form only
// where one is required, and reports what they chose. Everywhere else it
// resolves immediately and personalised ads are served.
//
// The failure mode is deliberately conservative: any error, and we fall back to
// non-personalised. Under-monetising is recoverable; serving targeted ads to
// someone who declined is not.
// ==========================================
import { Platform } from 'react-native';
import mobileAds, {
	AdsConsent,
	AdsConsentStatus,
	MaxAdContentRating,
} from 'react-native-google-mobile-ads';

/**
 * App Tracking Transparency (iOS only).
 *
 * UMP consent alone is not enough on iOS: without ATT permission the system
 * withholds the advertising identifier, and ads stay effectively untargeted no
 * matter what the consent form said. Both are required, in that order.
 *
 * Optional dependency so the bundle builds before it is installed:
 *
 *     npx expo install expo-tracking-transparency
 */
let Tracking = null;
try {
	// eslint-disable-next-line global-require, import/no-unresolved
	Tracking = require('expo-tracking-transparency');
} catch (e) {
	Tracking = null;
}

/** For tests. */
export const __setTracking = (m) => {
	Tracking = m;
};

export const hasTrackingModule = () => !!Tracking?.requestTrackingPermissionsAsync;

/**
 * Ask for ATT, on iOS, once.
 *
 * Returns false on Android (where it does not apply and the identifier is
 * governed by UMP alone), and on any failure — the caller treats that as
 * "no tracking", which is the safe direction.
 */
export async function requestTracking() {
	if (Platform.OS !== 'ios') return true; // not applicable
	if (!hasTrackingModule()) return false;
	try {
		const { status } = await Tracking.requestTrackingPermissionsAsync();
		return status === 'granted';
	} catch (e) {
		return false;
	}
}

/** Personalised until proven otherwise? No — the reverse. */
let personalized = false;
let initialised = false;

/**
 * Resolves once the ads SDK is actually ready to take requests.
 *
 * This exists because consent must be gathered before initialize(), which
 * makes startup asynchronous — and ad components mount immediately. Without
 * waiting, a native ad requested at mount fires before the SDK is up, fails,
 * and renders nothing. That is exactly why the Progress ad stopped appearing.
 */
let resolveReady;
const readyPromise = new Promise((resolve) => {
	resolveReady = resolve;
});

export const adsReady = () => readyPromise;

/** What every ad request should pass. */
export const adRequestOptions = () => ({
	requestNonPersonalizedAdsOnly: !personalized,
});

export const isPersonalized = () => personalized;

/** For tests. */
export const __reset = (state = {}) => {
	personalized = !!state.personalized;
	initialised = !!state.initialised;
};

/**
 * Gather consent, then start the ads SDK.
 *
 * Order matters: the SDK must not be initialised before consent is resolved,
 * or the first requests go out under the wrong basis.
 *
 * @returns {Promise<{personalized:boolean}>}
 */
export async function initialiseAds() {
	if (initialised) return readyPromise.then(() => ({ personalized }));
	initialised = true;

	try {
		const info = await AdsConsent.requestInfoUpdate();

		// Only shows a form where the user's region requires one; a no-op
		// elsewhere.
		if (info.isConsentFormAvailable) {
			await AdsConsent.loadAndShowConsentFormIfRequired();
		}

		const status = await AdsConsent.getConsentInfo();
		// OBTAINED means they were asked and agreed. NOT_REQUIRED means no rule
		// applies to their region — the common case outside Europe, and the one
		// that was costing the most.
		personalized =
			status.status === AdsConsentStatus.OBTAINED ||
			status.status === AdsConsentStatus.NOT_REQUIRED;

		// iOS needs BOTH. Ask only after UMP has resolved: two permission
		// prompts racing each other is a poor first impression, and Apple
		// expects ATT to follow any explanation you show first.
		if (personalized) {
			const tracking = await requestTracking();
			if (!tracking) personalized = false;
		}
	} catch (e) {
		// Network failure, misconfigured messaging, anything else: stay on
		// non-personalised rather than guess.
		personalized = false;
	}

	try {
		await mobileAds().setRequestConfiguration({
			// A downloader is general-audience; keep ad content in line with that.
			maxAdContentRating: MaxAdContentRating.PG,
			tagForChildDirectedTreatment: false,
			tagForUnderAgeOfConsent: false,
		});
		await mobileAds().initialize();
	} catch (e) {
		// The SDK retries on first request; unblock waiters either way rather
		// than leaving every ad component hanging on a promise that never
		// settles.
	} finally {
		resolveReady();
	}

	return { personalized };
}

/**
 * Reopen the consent form so a user can change their mind.
 *
 * Required in regulated regions, and worth surfacing in Settings regardless.
 */
export async function showConsentForm() {
	try {
		await AdsConsent.showPrivacyOptionsForm();
		const status = await AdsConsent.getConsentInfo();
		personalized =
			status.status === AdsConsentStatus.OBTAINED ||
			status.status === AdsConsentStatus.NOT_REQUIRED;
		return true;
	} catch (e) {
		return false;
	}
}

/** Whether to offer the privacy-options entry in Settings. */
export async function privacyOptionsRequired() {
	try {
		const status = await AdsConsent.getConsentInfo();
		return !!status.isConsentFormAvailable;
	} catch (e) {
		return false;
	}
}
