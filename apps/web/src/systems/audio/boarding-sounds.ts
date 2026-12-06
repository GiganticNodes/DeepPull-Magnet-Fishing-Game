import type { SoundSlotId } from '../../assets/manifest.ts';

/**
 * Getting in and out of the vehicle as it happens on screen (audio v2): the door clicks open
 * when it starts to swing and thuds shut when it closes (the door share of the boarding
 * sequence, `systems/driving/boarding.ts`), the seat belt and the key once the driver sits, the
 * engine catching a moment later, and the engine stopping as the driver starts to get out. The
 * engine is "on" from its start to its stop; a vehicle the player sat in long enough ticks as it
 * cools after. Pure: the caller reads the boarding state each frame and plays what a step returns.
 */

/** A door counts as open past this share, and as shut again under it. */
export const DOOR_OPEN_SHARE = 0.04;
/** A door shuts with a thud only when it swung at least this far open. */
export const DOOR_SLAM_SHARE = 0.15;
/** Seconds from the seat belt and key to the engine catching. */
export const KEY_TO_ENGINE_SECONDS = 0.7;
/** Seconds after the engine stops that the cooling ticks start. */
export const COOLING_DELAY_SECONDS = 2.5;
/** The engine must have run this long (s) to tick as it cools. */
export const COOLING_AFTER_SECONDS = 20;

export interface BoardingInput {
  /** Seconds on a steady clock. */
  readonly now: number;
  /** True while the player is in the driving mode of the world. */
  readonly driving: boolean;
  /** The sequence running: getting in, getting out, or none. */
  readonly sequence: 'enter' | 'exit' | undefined;
  /** How far the driver's and the passenger's door are open, 0 to 1. */
  readonly door: number;
  readonly passengerDoor: number;
}

/** One sound: a slot and its delay in seconds; `at` the vehicle when `vehicle` is true. */
export interface BoardingShot {
  readonly id: SoundSlotId;
  readonly delay: number;
}

export class BoardingSounds {
  /** True while the engine runs. */
  engineOn = false;

  private sequence: 'enter' | 'exit' | undefined;
  private driving = false;
  private readonly doorOpen: [boolean, boolean] = [false, false];
  private readonly doorMost: [number, number] = [0, 0];
  private startAt: number | undefined;
  private engineSince = 0;
  private started = false;

  step(input: BoardingInput, out: BoardingShot[]): BoardingShot[] {
    out.length = 0;
    if (!this.started) {
      // Whatever the state when audio begins, it is not news: a vehicle already driven runs.
      this.started = true;
      this.sequence = input.sequence;
      this.driving = input.driving;
      this.engineOn = input.driving && input.sequence === undefined;
      this.engineSince = input.now;
      this.doorOpen[0] = input.door > DOOR_OPEN_SHARE;
      this.doorOpen[1] = input.passengerDoor > DOOR_OPEN_SHARE;
      return out;
    }
    this.doors(input.door, 0, out);
    this.doors(input.passengerDoor, 1, out);

    const ended = this.sequence !== undefined && input.sequence !== this.sequence;
    // The driver sits: the belt and the key, then the engine.
    if (ended && this.sequence === 'enter' && input.driving) {
      out.push({ id: 'seatbelt-and-key', delay: 0 });
      this.startAt = input.now + KEY_TO_ENGINE_SECONDS;
    }
    // In the driving mode without a sequence (a placement, a trip): the engine just runs.
    if (input.driving && !this.driving && input.sequence === undefined && !ended) {
      this.startAt = input.now;
    }
    // Getting out begins, or the driving mode ends without one: the engine stops.
    const leaving =
      (input.sequence === 'exit' && this.sequence !== 'exit') ||
      (!input.driving && this.driving && input.sequence === undefined);
    if (leaving) {
      this.startAt = undefined;
      if (this.engineOn) {
        out.push({ id: 'engine-stop', delay: 0 });
        if (input.now - this.engineSince >= COOLING_AFTER_SECONDS) {
          out.push({ id: 'engine-cooling-tick', delay: COOLING_DELAY_SECONDS });
        }
      }
      this.engineOn = false;
    }
    if (this.startAt !== undefined && input.now >= this.startAt && input.driving) {
      this.startAt = undefined;
      out.push({ id: 'engine-start', delay: 0 });
      this.engineOn = true;
      this.engineSince = input.now;
    }
    this.sequence = input.sequence;
    this.driving = input.driving;
    return out;
  }

  private doors(share: number, index: 0 | 1, out: BoardingShot[]): void {
    const open = this.doorOpen[index];
    if (!open && share > DOOR_OPEN_SHARE) {
      this.doorOpen[index] = true;
      this.doorMost[index] = share;
      out.push({ id: 'vehicle-door-open', delay: 0 });
      return;
    }
    if (open) {
      this.doorMost[index] = Math.max(this.doorMost[index], share);
      if (share <= DOOR_OPEN_SHARE) {
        this.doorOpen[index] = false;
        if (this.doorMost[index] >= DOOR_SLAM_SHARE) {
          out.push({ id: 'vehicle-door-close', delay: 0 });
        }
      }
    }
  }
}
