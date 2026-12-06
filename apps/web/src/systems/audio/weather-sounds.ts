import type { SoundSlotId } from '../../assets/manifest.ts';
import type { OutdoorConditions } from './soundscape.ts';

/**
 * Weather now and then (sound inventory section 5.9): thunder rolls in heavy rain, gusts of
 * wind blow over the open hills and Quarry Lake, and songbirds call on dry days. Outdoors only. Pure: the caller asks a few
 * times a second with the clock, and plays what it returns.
 */

/** Seconds between two rolls of thunder in heavy rain, at least and at most. */
export const THUNDER_GAP_SECONDS: readonly [number, number] = [18, 55];
/** The share of thunder that strikes close. */
export const CLOSE_THUNDER_SHARE = 0.25;
/** Seconds between two gusts of wind where the wind blows, at least and at most. */
export const GUST_GAP_SECONDS: readonly [number, number] = [16, 40];
/** Seconds between two songbird calls on a dry day, at least and at most. */
export const BIRD_GAP_SECONDS: readonly [number, number] = [10, 28];

export interface WeatherInput {
  /** Seconds on any steady clock. */
  readonly now: number;
  readonly conditions: OutdoorConditions;
  /** True outside a building (no counter open). */
  readonly outdoors: boolean;
  /** True on open ground where the wind blows: the hills between the places, Quarry Lake. */
  readonly windy: boolean;
}

function gap([low, high]: readonly [number, number], random: () => number): number {
  return low + (high - low) * random();
}

export class WeatherSounds {
  private thunderAt: number | undefined;
  private gustAt: number | undefined;
  private birdAt: number | undefined;

  private readonly random: () => number;

  constructor(random: () => number) {
    this.random = random;
  }

  step(input: WeatherInput): SoundSlotId[] {
    const sounds: SoundSlotId[] = [];
    if (input.outdoors && input.conditions.heavy === true) {
      // The first roll comes a part of a gap after the heavy rain begins, not with it.
      this.thunderAt ??= input.now + gap(THUNDER_GAP_SECONDS, this.random) * 0.5;
      if (input.now >= this.thunderAt) {
        // Most storms rumble far off; now and then a strike lands close.
        sounds.push(this.random() < CLOSE_THUNDER_SHARE ? 'thunder-close' : 'thunder-distant');
        this.thunderAt = input.now + gap(THUNDER_GAP_SECONDS, this.random);
      }
    } else {
      this.thunderAt = undefined;
    }
    if (input.outdoors && input.windy) {
      this.gustAt ??= input.now + gap(GUST_GAP_SECONDS, this.random) * 0.5;
      if (input.now >= this.gustAt) {
        sounds.push('wind-gust');
        this.gustAt = input.now + gap(GUST_GAP_SECONDS, this.random);
      }
    } else {
      this.gustAt = undefined;
    }
    if (input.outdoors && !input.conditions.night && !input.conditions.rain) {
      this.birdAt ??= input.now + gap(BIRD_GAP_SECONDS, this.random) * 0.5;
      if (input.now >= this.birdAt) {
        sounds.push('bird-calls');
        this.birdAt = input.now + gap(BIRD_GAP_SECONDS, this.random);
      }
    } else {
      this.birdAt = undefined;
    }
    return sounds;
  }
}
