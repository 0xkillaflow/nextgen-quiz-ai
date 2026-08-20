import { describe, expect, it } from 'vitest';
import { PASS_THRESHOLD, daysUntilDue, initialState, isDue, schedule } from '../src/srs/scheduler';

const NOW = Date.UTC(2026, 7, 19, 12, 0, 0);
const DAY = 24 * 60 * 60_000;

describe('schedule', () => {
  it('sends a first pass one day out', () => {
    const state = schedule(null, 1, NOW);
    expect(state.reps).toBe(1);
    expect(state.intervalDays).toBe(1);
    expect(state.dueAt).toBe(NOW + DAY);
  });

  it('follows the 1 / 6 / ease progression', () => {
    const first = schedule(null, 1, NOW);
    const second = schedule(first, 1, NOW);
    const third = schedule(second, 1, NOW);

    expect(second.intervalDays).toBe(6);
    expect(third.intervalDays).toBe(Math.round(6 * second.ease));
  });

  it('brings a failed quiz back in ten minutes', () => {
    const state = schedule(schedule(null, 1, NOW), 0.2, NOW);
    expect(state.dueAt).toBe(NOW + 10 * 60_000);
    expect(state.reps).toBe(0);
    expect(state.lapses).toBe(1);
  });

  it('lowers ease on a lapse and never below 1.3', () => {
    let state = schedule(null, 1, NOW);
    const before = state.ease;
    state = schedule(state, 0, NOW);
    expect(state.ease).toBeLessThan(before);

    for (let i = 0; i < 20; i++) state = schedule(state, 0, NOW);
    expect(state.ease).toBe(1.3);
  });

  it('caps ease so intervals cannot run away', () => {
    let state = schedule(null, 1, NOW);
    for (let i = 0; i < 50; i++) state = schedule(state, 1, NOW);
    expect(state.ease).toBeLessThanOrEqual(2.8);
  });

  it('treats the pass threshold as the boundary', () => {
    expect(schedule(null, PASS_THRESHOLD, NOW).reps).toBe(1);
    expect(schedule(null, PASS_THRESHOLD - 0.01, NOW).lapses).toBe(1);
  });
});

describe('due helpers', () => {
  it('reports a fresh quiz as due immediately', () => {
    expect(isDue(initialState(NOW), NOW)).toBe(true);
  });

  it('counts days to the next review', () => {
    const state = schedule(schedule(null, 1, NOW), 1, NOW);
    expect(daysUntilDue(state, NOW)).toBe(6);
  });
});
