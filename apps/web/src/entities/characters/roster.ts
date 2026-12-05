import { CHARACTER_IDS, LAKE, type CharacterId } from '@deeppull/game-data';

import type { ModelSlotId } from '../../assets/manifest.ts';
import { TOWN_CHARACTER_POSES } from '../../scenes/town/town-layout.ts';
import { frameToWorld, lakeFrame } from '../../systems/locations/location-data.ts';
import { lakeSite, type Pose } from '../../systems/world-layout.ts';
import { FIGURE_HEIGHT_METERS, type Look } from './figure.ts';

/**
 * The seven characters of PRD 5.4 in the world: where each stands and how its placeholder looks.
 * Six keep a counter in Town; the angler waits at the Village Pond jetty. Their behavior is
 * decoration (CLAUDE.md section 9): it follows the player's position only, never game state.
 */

/**
 * How tall the kid stands, to the top of the cap, in meters: a child of ten to twelve, the
 * height of the `kid` model (C-146, reshaped from the sheet's 1.35 m toddler proportions).
 */
export const KID_HEIGHT_METERS = 1.42;

/** How close the player walks up to a character to talk, in meters. */
export const TALK_REACH_METERS = 3;

/**
 * Where the angler waits at Village Pond, in the location frame: on the near shore a few steps
 * to the right of the jetty's land end, dry on both the placeholder lake and the location.
 */
export const ANGLER_SPOT = { across: 3, toward: -25.5 } as const;

/** The angler at Village Pond, turned to the landing where the player arrives. */
function anglerPose(): Pose {
  const site = lakeSite(LAKE.villagePond);
  const at = frameToWorld(lakeFrame(LAKE.villagePond), ANGLER_SPOT.across, ANGLER_SPOT.toward);
  return { x: at.x, z: at.z, heading: site.heading + Math.PI };
}

export const CHARACTER_POSES: Readonly<Record<CharacterId, Pose>> = {
  ...TOWN_CHARACTER_POSES,
  angler: anglerPose(),
};

const SKIN = ['#e0b48f', '#c68a62', '#8d5a3b', '#f1c9a5'] as const;

export const CHARACTER_LOOKS: Readonly<Record<CharacterId, Look>> = {
  merchant: {
    skin: SKIN[1],
    hair: '#3a2a1e',
    shirt: '#d9c9a3',
    trousers: '#4a4f57',
    shoes: '#2f2822',
    hat: 'flat',
    hatColor: '#5e4630',
    apron: '#6b4b33',
  },
  mechanic: {
    skin: SKIN[0],
    hair: '#5a3a24',
    shirt: '#3f6e8c',
    trousers: '#3f6e8c',
    shoes: '#2b2b2b',
    hat: 'cap',
    hatColor: '#c8553d',
  },
  fuelAttendant: {
    skin: SKIN[2],
    hair: '#1f1a17',
    shirt: '#5f8a4a',
    trousers: '#3d4448',
    shoes: '#2b2b2b',
    hat: 'cap',
    hatColor: '#efe8d6',
  },
  curator: {
    skin: SKIN[3],
    hair: '#b9b6ad',
    shirt: '#3a3f4b',
    trousers: '#2e323b',
    shoes: '#1f1a17',
    hat: 'none',
    glasses: true,
  },
  streetVendor: {
    skin: SKIN[1],
    hair: '#2a1d15',
    shirt: '#d2a23a',
    trousers: '#5e4630',
    shoes: '#3b2f26',
    hat: 'straw',
    hatColor: '#e9d9a0',
  },
  kid: {
    skin: SKIN[0],
    hair: '#7a4a2a',
    shirt: '#5ea2e0',
    trousers: '#4a4f57',
    shoes: '#c8553d',
    hat: 'none',
    // A child of ten to twelve: 1.42 m like the kid's model, against the 1.8 m adult figure. The
    // capsule of `characterSolid` scales with it.
    scale: KID_HEIGHT_METERS / FIGURE_HEIGHT_METERS,
  },
  angler: {
    skin: SKIN[2],
    hair: '#4a4a46',
    shirt: '#c8b88a',
    trousers: '#3c4a3a',
    shoes: '#2b2b2b',
    hat: 'bucket',
    hatColor: '#6f7a55',
    vest: '#6f7a55',
  },
};

/** The look of the player's own figure until the cosmetics give it more. */
export const PLAYER_LOOK: Look = {
  skin: SKIN[0],
  hair: '#3a2a1e',
  shirt: '#b9532f',
  trousers: '#34404a',
  shoes: '#2b2b2b',
  hat: 'cap',
  hatColor: '#24413e',
};

/** Every character, in the order of PRD 5.4. */
export const ROSTER: readonly CharacterId[] = CHARACTER_IDS;

/** The model slot of each character in the asset manifest (PRD 15.3 group 10). */
export const CHARACTER_SLOTS: Readonly<Record<CharacterId, ModelSlotId>> = {
  merchant: 'merchant',
  mechanic: 'mechanic',
  fuelAttendant: 'fuel-attendant',
  curator: 'curator',
  streetVendor: 'street-vendor',
  kid: 'kid',
  angler: 'angler',
};
