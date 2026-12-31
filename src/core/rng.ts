export interface Rng {
  next(): number;
  int(minInclusive: number, maxInclusive: number): number;
  pickWeighted<T>(items: ReadonlyArray<{ value: T; weight: number }>): T;
}

/**
 * Mulberry32 PRNG — fast, clean, seedable for deterministic testing and true-random gameplay.
 */
export function createRng(seed: number = (Date.now() ^ (Math.random() * 0xffffffff)) >>> 0): Rng {
  let state = seed >>> 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const int = (minInclusive: number, maxInclusive: number): number => {
    return minInclusive + Math.floor(next() * (maxInclusive - minInclusive + 1));
  };

  const pickWeighted = <T>(items: ReadonlyArray<{ value: T; weight: number }>): T => {
    let total = 0;
    for (const item of items) {
      total += item.weight;
    }
    let roll = next() * total;
    for (const item of items) {
      roll -= item.weight;
      if (roll <= 0) {
        return item.value;
      }
    }
    return items[items.length - 1].value;
  };

  return { next, int, pickWeighted };
}
