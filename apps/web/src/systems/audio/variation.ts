import type { CategoryRule } from './audio-mix.ts';

/**
 * Variation of repeated sounds (audio v2): the takes of a slot play round-robin in a shuffled
 * order, never the same take twice in a row (also across a reshuffle), and each play gets a
 * small random pitch and level within its category's ranges. Pure, with an injected random.
 */

/**
 * A shuffled bag of take indices: every take plays once per round, in a new order each round,
 * and the first take of a round is never the last of the round before.
 */
export class RoundRobin {
  private readonly order: number[] = [];
  private next = 0;
  private last = -1;
  private readonly random: () => number;

  constructor(random: () => number) {
    this.random = random;
  }

  /** The next take of `count` takes. */
  take(count: number): number {
    if (count <= 1) {
      this.last = 0;
      return 0;
    }
    if (this.order.length !== count || this.next >= count) this.shuffle(count);
    const index = this.order[this.next] ?? 0;
    this.next += 1;
    this.last = index;
    return index;
  }

  private shuffle(count: number): void {
    this.order.length = count;
    for (let index = 0; index < count; index += 1) this.order[index] = index;
    for (let index = count - 1; index > 0; index -= 1) {
      const pick = Math.min(index, Math.floor(this.random() * (index + 1)));
      const held = this.order[index] ?? 0;
      this.order[index] = this.order[pick] ?? 0;
      this.order[pick] = held;
    }
    // No immediate repeat across the seam of two rounds.
    if (this.order[0] === this.last) {
      const held = this.order[0];
      this.order[0] = this.order[count - 1] ?? 0;
      this.order[count - 1] = held;
    }
    this.next = 0;
  }
}

/** The pitch and level of one play. */
export interface Jitter {
  /** Playback rate, 1 as recorded. */
  readonly rate: number;
  /** Level multiplier, at most 1. */
  readonly level: number;
}

/** A random pitch and level for one play of a sound of `rule`'s category. */
export function jitterOf(
  rule: Pick<CategoryRule, 'pitch' | 'level'>,
  random: () => number,
): Jitter {
  const rate = 1 + (random() * 2 - 1) * rule.pitch;
  const level = 1 - random() * rule.level;
  return { rate, level };
}
