/**
 * Spaced repetition scheduling — an SM-2 variant, kept deliberately small.
 *
 * Pure functions over plain data: no dates from the ambient clock, no storage,
 * no DOM. Every decision is driven by the score the grader produced, which
 * makes the whole scheduler exercisable from unit tests.
 */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Scheduling state for one quiz. */
export interface SrsState {
  /** SM-2 easiness factor. Higher means longer gaps. Never below 1.3. */
  readonly ease: number;
  /** Current interval in days. */
  readonly intervalDays: number;
  /** Epoch milliseconds when the quiz becomes due. */
  readonly dueAt: number;
  /** Consecutive successful reviews. Reset to 0 by a lapse. */
  readonly reps: number;
  /** How many times this quiz has been forgotten. */
  readonly lapses: number;
}

/** Score at or above which a review counts as a pass. */
export const PASS_THRESHOLD = 0.6;

/** State for a quiz that has never been reviewed. */
export function initialState(now: number): SrsState {
  return { ease: 2.5, intervalDays: 0, dueAt: now, reps: 0, lapses: 0 };
}

/**
 * Computes the next review from the previous state and the attempt's score.
 *
 * A failed review is scheduled ten minutes out rather than one day: the point
 * of a lapse is to see the material again while the correction is still fresh,
 * and a same-session repeat is what actually moves it back into memory.
 *
 * @param previous - prior state, or `null` for a first review
 * @param score - normalised quiz score, `0..1`
 * @param now - epoch milliseconds; injected so tests need no fake timers
 */
export function schedule(previous: SrsState | null, score: number, now: number): SrsState {
  const state = previous ?? initialState(now);
  const quality = Math.round(Math.max(0, Math.min(1, score)) * 5);

  if (score < PASS_THRESHOLD) {
    return {
      ease: Math.max(1.3, state.ease - 0.2),
      intervalDays: 0,
      dueAt: now + 10 * MINUTE,
      reps: 0,
      lapses: state.lapses + 1,
    };
  }

  const reps = state.reps + 1;
  const intervalDays =
    reps === 1 ? 1 : reps === 2 ? 6 : Math.max(1, Math.round(state.intervalDays * state.ease));

  // Standard SM-2 easiness update, clamped at both ends: unbounded growth
  // pushes well-known material years out, which reads as broken to the user.
  const delta = 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02);
  const ease = Math.max(1.3, Math.min(2.8, state.ease + delta));

  return { ease, intervalDays, dueAt: now + intervalDays * DAY, reps, lapses: state.lapses };
}

/** True when the quiz is due at or before `now`. */
export function isDue(state: SrsState, now: number): boolean {
  return state.dueAt <= now;
}

/** Days until due, negative when overdue. Used for grouping in the panel. */
export function daysUntilDue(state: SrsState, now: number): number {
  return Math.ceil((state.dueAt - now) / DAY);
}
