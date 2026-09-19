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
//
// ==========================================
// NO App Tracking Transparency. On purpose.
// ==========================================
// This app does not track users, so it asks for nothing, declares nothing, and
// links no ATT framework. On iOS that means the advertising identifier stays
// unavailable and ads are effectively untargeted there regardless of what UMP
// returned. That is the price, and it is paid knowingly.
//
// The alternative costs more than it earns here. ATT only works when three
// things agree - NSUserTrackingUsageDescription in Info.plist, an actual call
// to requestTrackingPermissionsAsync, and the "Data Used to Track You" labels
// in App Store Connect - and any mismatch is a rejection. The sibling app in
// this account lost four submissions to exactly that:
//
//   2.1       twice, for a prompt that never appeared because the call fired
//             from the first useEffect, before the app was
//             UIApplicationStateActive, where iOS silently declines to present
//   5.1.2(i)  labels declaring tracking that no prompt could authorise
//   2.1(a)    a launch crash, when the plist key was removed but the call was
//             left behind: NSInvalidArgumentException, and a native ObjC throw
//             that no JavaScript try/catch can intercept
//
// UMP stays. It is a separate mechanism, it governs consent rather than the
// identifier, and outside the EEA/UK it resolves immediately.
//
// If ATT is ever reinstated, gate it on AppState 'active' - not on mount - and
// update the privacy labels in the same change.
// ==========================================
import { Platform } from 'react-native';
import mobileAds, {
	AdsConsent,
	AdsConsentStatus,
	MaxAdContentRating,
} from 'react-native-google-mobile-ads';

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

		// NO App Tracking Transparency, deliberately. See the header note.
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
