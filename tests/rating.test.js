// ==========================================
// Review prompt timing.
//
// iOS gives a user three review prompts a year across all apps, silently
// ignores the fourth, and never tells you which happened. That makes this the
// rare piece of UI you cannot verify by running it: the bug is not "the sheet
// looked wrong", it is "we spent a prompt on someone two minutes into the app
// and now cannot ask the user who has saved forty files".
//
// So the decision is pulled out into a pure function and pinned here.
// ==========================================
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { loadSrc } = require('./helpers/loadEsm');

const {
	shouldAsk,
	MIN_SAVES_BEFORE_ASK,
	ASK_COOLDOWN_MS,
} = loadSrc('rating.js');

const DAY = 24 * 60 * 60 * 1000;

describe('review prompt timing', () => {
	test('never asks before the user has actually used the app', () => {
		for (let saves = 0; saves < MIN_SAVES_BEFORE_ASK; saves += 1) {
			assert.equal(
				shouldAsk({ saves, lastAskedAt: 0 }),
				false,
				`asked after only ${saves} save(s)`,
			);
		}
	});

	test('asks once the save threshold is reached', () => {
		assert.equal(
			shouldAsk({ saves: MIN_SAVES_BEFORE_ASK, lastAskedAt: 0 }),
			true,
		);
	});

	test('does not ask again inside the cooldown', () => {
		const now = Date.now();
		assert.equal(
			shouldAsk({ saves: 50, lastAskedAt: now - DAY }, now),
			false,
			'asked again a day later',
		);
		assert.equal(
			shouldAsk({ saves: 50, lastAskedAt: now - (ASK_COOLDOWN_MS - DAY) }, now),
			false,
			'asked one day short of the cooldown',
		);
	});

	test('asks again once the cooldown has passed', () => {
		const now = Date.now();
		assert.equal(
			shouldAsk({ saves: 50, lastAskedAt: now - (ASK_COOLDOWN_MS + DAY) }, now),
			true,
		);
	});

	test('the cooldown is long enough to matter', () => {
		// Three prompts a year is the iOS budget. A cooldown shorter than a
		// month would let a heavy user burn all three in a fortnight.
		assert.ok(
			ASK_COOLDOWN_MS >= 30 * DAY,
			'cooldown is short enough to waste the yearly budget',
		);
	});

	test('survives a missing or empty state', () => {
		assert.equal(shouldAsk(null), false);
		assert.equal(shouldAsk(undefined), false);
		assert.equal(shouldAsk({}), false);
	});
});
