/**
 * A tiny seeded PRNG.
 *
 * Shuffling has to be deterministic per attempt: the code block re-renders on
 * every note edit, mode switch and scroll-back, and options jumping around
 * between renders is disorienting. Seeding from the session id keeps the order
 * stable for the duration of an attempt and fresh on the next one.
 */
export interface Rng {
  /** Returns a float in `[0, 1)`. */
  next(): number;
}

/** mulberry32 — 32-bit state, good enough for shuffling, four lines long. */
export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  return {
    next(): number {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

/** FNV-1a. Turns a quiz id or session id into a numeric seed. */
export function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Fisher–Yates on a copy of `items`. */
export function shuffled<T>(items: readonly T[], rng: Rng): T[] {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [result[i], result[j]] = [result[j] as T, result[i] as T];
  }
  return result;
}

/**
 * Returns a shuffled list of `0..length-1`, i.e. a display-order → canonical-
 * index mapping. Question types shuffle the *view* and keep answers in
 * canonical indices, so a shuffled quiz still grades against the YAML.
 */
export function shuffledIndices(length: number, rng: Rng): number[] {
  return shuffled(Array.from({ length }, (_, i) => i), rng);
}
