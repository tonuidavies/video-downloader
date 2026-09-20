// ==========================================
// Review prompt.
//
// Ratings are the whole reason this exists. An app with none converts a
// fraction of the installs its ranking earns it - people reach the page and
// bounce - and the only way out is to ask at a moment the user is actually
// pleased.
//
// The rules below are not politeness, they are what makes the ask work:
//
//   * Ask after a success, never after an error. The moment a file lands is
//     the one time the user is demonstrably getting what they came for.
//   * Not on the first save. Someone two minutes into an app has no opinion
//     worth collecting, and spending a prompt on them wastes one of the three
//     iOS will allow all year.
//   * Never alongside an interstitial. Two modals stacked on one download is
//     how you earn the one-star you were fishing for.
//
// iOS silently ignores requestReview() once a user has seen three prompts in
// twelve months, and there is no callback to tell you it did nothing. So the
// local cooldown here is not the real limit - it exists so that we spend our
// three on people who have stuck around, rather than burning them early.
// ==========================================
import { loadRating, saveRating } from './storage';

/*
	Resolved lazily, not imported at module scope.

	A top-level `import` of a native module runs before any try/catch in this
	file can protect it, so a build where the module failed to link takes the
	whole app down with "[runtime not ready]: Cannot find native module" - a red
	screen at startup, before a single pixel of the app renders. Observed
	exactly that on iPad against a client built before the package existed.

	A rating prompt is the least important thing in the app. It must not be
	capable of preventing launch, whatever happens to its native half.
*/
function storeReview() {
	try {
		// eslint-disable-next-line global-require
		return require('expo-store-review');
	} catch (e) {
		return null;
	}
}

/** Completed saves before the first ask. */
export const MIN_SAVES_BEFORE_ASK = 3;

/** Minimum gap between asks. Deliberately long - see the header. */
export const ASK_COOLDOWN_MS = 120 * 24 * 60 * 60 * 1000; // ~4 months

const DEFAULTS = { saves: 0, lastAskedAt: 0 };

const load = () => loadRating(DEFAULTS);

/**
 * Decide whether this moment earns an ask.
 *
 * Split out from the effect so it can be reasoned about and tested without a
 * store, a clock or a native module.
 *
 * @param {{saves: number, lastAskedAt: number}} state
 * @param {number} now
 */
export function shouldAsk(state, now = Date.now()) {
	if (!state) return false;

	/*
		Coerce before comparing. A missing `saves` makes `state.saves < 3` a
		NaN comparison, which is false - so the guard falls through and an
		empty or half-written state asks immediately, on the user's very first
		save. That is the precise failure this module exists to prevent, and it
		is invisible without a test because the state is normally well-formed.
	*/
	const saves = Number(state.saves) || 0;
	const lastAskedAt = Number(state.lastAskedAt) || 0;

	if (saves < MIN_SAVES_BEFORE_ASK) return false;
	if (lastAskedAt && now - lastAskedAt < ASK_COOLDOWN_MS) return false;
	return true;
}

/**
 * Record a completed save and ask for a review if this one earns it.
 *
 * Fire-and-forget: every path swallows its own errors. A rating prompt must
 * never be able to affect a download that already succeeded.
 *
 * @param {boolean} [suppressed] true when something else is already on screen
 *   (an interstitial, typically). The save still counts - it just does not get
 *   to trigger the ask.
 */
export async function recordSaveAndMaybeAsk(suppressed = false) {
	try {
		const state = await load();
		const next = { ...state, saves: (state.saves || 0) + 1 };

		if (suppressed || !shouldAsk(next)) {
			await saveRating(next);
			return false;
		}

		// isAvailableAsync: the API exists on this platform at all.
		// hasAction: iOS is willing to do something if asked right now.
		const SR = storeReview();
		if (!SR) {
			await saveRating(next);
			return false;
		}
		const available = await SR.isAvailableAsync();
		if (!available || !(await SR.hasAction())) {
			await saveRating(next);
			return false;
		}

		await SR.requestReview();

		// Stamp the time even though iOS may have shown nothing. We cannot tell
		// the difference, and re-asking on the next save on the assumption it
		// was ignored is exactly the behaviour the cooldown exists to prevent.
		await saveRating({ ...next, lastAskedAt: Date.now() });
		return true;
	} catch (e) {
		return false;
	}
}

/** For tests. */
export const __reset = async () => saveRating(DEFAULTS);
