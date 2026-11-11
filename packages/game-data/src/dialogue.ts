import { MISSIONS } from './missions.ts';
import { SKU_FAMILY, shopItemBySku, type SkuFamily } from './shop.ts';
import type { PerTier } from './types.ts';
import { CELL_COOLDOWN_SECONDS, ZONES } from './world.ts';

/**
 * The people of Town and the pond, and everything they say (PRD 5.4 and 8.19). Characters speak
 * about public facts only: rules, places, and prices. A line never names a value of the
 * lakebed, and the client never picks a line from anything but the player's own state.
 *
 * Lines are short: the client shows one at a time as a subtitle, so each stays one line of at
 * most `MAX_LINE_LENGTH` characters.
 */

/** The seven characters of PRD 5.4. Sellers use the same ids as `Seller`. */
export const CHARACTER_IDS = [
  'merchant',
  'mechanic',
  'fuelAttendant',
  'curator',
  'streetVendor',
  'kid',
  'angler',
] as const;

export type CharacterId = (typeof CHARACTER_IDS)[number];

export interface Character {
  readonly id: CharacterId;
  /** The name on the subtitles and on the interaction prompt. */
  readonly name: string;
  /** Where the character works (PRD 5.4). */
  readonly place: string;
}

export const CHARACTERS: Readonly<Record<CharacterId, Character>> = {
  merchant: { id: 'merchant', name: 'Merchant', place: 'Scrap and antiques shop' },
  mechanic: { id: 'mechanic', name: 'Mechanic', place: 'Workshop and garage' },
  fuelAttendant: { id: 'fuelAttendant', name: 'Fuel attendant', place: 'Fuel station' },
  curator: { id: 'curator', name: 'Curator', place: 'Museum' },
  streetVendor: { id: 'streetVendor', name: 'Street vendor', place: 'Market stall' },
  kid: { id: 'kid', name: 'Kid', place: 'Notice board' },
  angler: { id: 'angler', name: 'Angler', place: 'Village Pond jetty' },
};

/** The longest line a subtitle shows, in characters (the line length of the style guide). */
export const MAX_LINE_LENGTH = 70;

/** What every character says: a greeting the first time, then one of a few idle lines. */
export interface CharacterLines {
  readonly greeting: string;
  readonly idle: readonly string[];
}

export interface MerchantLines extends CharacterLines {
  /** The reaction to a sale, by the best tier in the hold that was sold. */
  readonly tierSold: PerTier<string>;
  /** Said before the first sale. */
  readonly firstSaleTip: string;
}

/** The families the mechanic sells: every shop family except permits and fuel. */
export type MechanicFamily = Exclude<keyof typeof SKU_FAMILY, 'permit' | 'fuel'>;

export interface MechanicLines extends CharacterLines {
  /** Said when a purchase of that family is settled. */
  readonly upgrade: Readonly<Record<MechanicFamily, string>>;
}

export interface FuelAttendantLines extends CharacterLines {
  /** Said when the current vehicle's tank is low. */
  readonly lowFuel: string;
  /** Said when the tow truck brought the player home. */
  readonly tow: string;
}

export interface CuratorLines extends CharacterLines {
  /** Said when a registration was the first of its code in the season. */
  readonly firstDiscovery: string;
  /** Said when a registration completed every direct item of a tier. */
  readonly setCompleted: string;
}

export interface KidLines extends CharacterLines {
  /** One line per mission, indexed by mission id (PRD 8.17). */
  readonly missions: readonly string[];
  /** Said when a mission is claimed. */
  readonly claim: string;
}

/** The angler's contextual tips (PRD 5.4): what each one is about. */
export const TIP_IDS = ['zones', 'strain', 'cooldown', 'cargo', 'containers', 'hazards'] as const;

export type TipId = (typeof TIP_IDS)[number];

export interface Tip {
  readonly id: TipId;
  readonly text: string;
}

export interface AnglerLines extends CharacterLines {
  readonly tips: readonly Tip[];
}

export interface Dialogue {
  readonly merchant: MerchantLines;
  readonly mechanic: MechanicLines;
  readonly fuelAttendant: FuelAttendantLines;
  readonly curator: CuratorLines;
  readonly streetVendor: CharacterLines;
  readonly kid: KidLines;
  readonly angler: AnglerLines;
}

const COOLDOWN_MINUTES = CELL_COOLDOWN_SECONDS / 60;
const [SHORE, MID, DEEP] = ZONES;

export const DIALOGUE: Dialogue = {
  merchant: {
    greeting: "Scrap or treasure, I buy it all. Let's see that hold.",
    idle: [
      'Rust sells. Gold sells better.',
      'Every bolt in that pond has a story. Some stories pay.',
      'Permits for the other lakes are on my shelf.',
      'Quarry Lake is shared. Get there before the others do.',
    ],
    tierSold: [
      'Junk, mostly. It still pays for the drive.',
      'Honest scrap. Fair coins for it.',
      'Now that is a decent haul.',
      'Rare pieces. Collectors will fight over these.',
      'Epic finds. I need to sit down.',
      'Legendary. In thirty years I have seen two of these.',
    ],
    firstSaleTip: 'Open every chest first. A closed one sells for nothing.',
  },
  mechanic: {
    greeting: 'Need more pull? You came to the right garage.',
    idle: [
      'A stronger magnet lifts what the pond kept from you.',
      'Longer cable, deeper water, bigger finds.',
      'The crane truck stays off the old bridge. Too heavy.',
      'Paint does not lift a thing. It still looks great.',
    ],
    upgrade: {
      vehicle: 'The keys are yours. Mind the weight limits out there.',
      magnet: 'Fresh magnet. That stuck one is coming up now.',
      cable: 'More cable. The deeper cells are in reach.',
      cargo: 'Bigger hold. Fewer trips back to Town.',
      detector: 'Sweep before you cast. It beeps for metal.',
      bombKit: 'Kit packed. Old shells pay a bounty now, not a fine.',
      cosmetic: 'Looks sharp. Everyone in Town will see it.',
    },
  },
  fuelAttendant: {
    greeting: 'Fill her up? The big trucks drink a lot.',
    idle: [
      'The starter car runs on fumes and good luck.',
      'Check the gauge before a long drive.',
      'Quarry Lake is the longest road. Fill up first.',
    ],
    lowFuel: 'Your tank is low. Fill up before you head out.',
    tow: 'Towed you in. Fill up before the next trip.',
  },
  curator: {
    greeting: 'Welcome to the museum. Every find tells the story of a lake.',
    idle: [
      'Register a find and the whole town sees it.',
      'Show a piece first and your name goes on a plaque.',
      'A full tier on the wall earns a bonus.',
      'Open a container before you register it.',
    ],
    firstDiscovery: 'A first discovery. Your name goes on the plaque.',
    setCompleted: 'That completes a whole tier. Splendid work.',
  },
  streetVendor: {
    greeting: 'Hats, vests, boots. Look the part by the water.',
    idle: [
      'Waders keep the pond out of your socks.',
      'Everyone at the lake can see your hat.',
      'Bright vests are back this season.',
    ],
  },
  kid: {
    greeting: 'Hi! I pin new jobs on the board every day.',
    idle: ['When I grow up I want the crane truck.', 'New jobs go up at midnight.'],
    missions: [
      'Job of the day: make 20 casts!',
      'Cast 10 times out in the Mid or Deep zone today!',
      'Fish in two different lakes today!',
      'Drive to a lake and back three times today!',
      'Buy something today. Fuel does not count!',
      'Register a find at the museum today!',
    ],
    claim: 'You did it! The coins are yours.',
  },
  angler: {
    greeting: 'Pull up a crate. The pond is calm today.',
    idle: ['Patience. The good stuff sits in the deep cells.'],
    tips: [
      {
        id: 'zones',
        text: `${SHORE.name}, ${MID.name}, ${DEEP.name}. A longer cable reaches farther out.`,
      },
      { id: 'strain', text: 'Stuck means too heavy. The strain says how much stronger to go.' },
      {
        id: 'cooldown',
        text: `A cast stirs the mud. That cell stays murky for ${COOLDOWN_MINUTES} minutes.`,
      },
      { id: 'cargo', text: 'When the hold is full, catches slip back. Sell in Town.' },
      { id: 'containers', text: 'Open chests before you sell. Closed ones are worth nothing.' },
      { id: 'hazards', text: 'Old shells lurk down there. A bomb kit turns them into a bounty.' },
    ],
  },
};

/** The line the kid says about a mission. Throws for an id that is not a mission. */
export function kidMissionLine(missionId: number): string {
  const line = MISSIONS.some((mission) => mission.id === missionId)
    ? DIALOGUE.kid.missions[missionId]
    : undefined;
  if (line === undefined) throw new RangeError(`Mission ${missionId} has no line.`);
  return line;
}

const FAMILY_NAMES = new Map<SkuFamily, keyof typeof SKU_FAMILY>(
  (Object.entries(SKU_FAMILY) as [keyof typeof SKU_FAMILY, SkuFamily][]).map(([name, family]) => [
    family,
    name,
  ]),
);

function isMechanicFamily(name: keyof typeof SKU_FAMILY): name is MechanicFamily {
  return name !== 'permit' && name !== 'fuel';
}

/**
 * The family of something the mechanic sells, for the mechanic's line about it. Undefined for
 * anything another character sells: permits, fuel, and wearables.
 */
export function mechanicFamilyOf(sku: number): MechanicFamily | undefined {
  const item = shopItemBySku(sku);
  if (item.seller !== 'mechanic') return undefined;
  const name = FAMILY_NAMES.get(item.family);
  return name !== undefined && isMechanicFamily(name) ? name : undefined;
}

// The tutorial (PRD 8.19). Steps 1 to 4 are the onboarding screens; the characters guide the
// player through steps 5 to 10 in the world.

export const TUTORIAL_STEPS = [5, 6, 7, 8, 9, 10] as const;

export type TutorialStep = (typeof TUTORIAL_STEPS)[number];

export type TutorialCueId =
  'drive' | 'firstCasts' | 'caught' | 'empty' | 'strain' | 'sell' | 'upgrade' | 'museum';

/** What a character says at one moment of the tutorial, one line after the other. */
export interface TutorialCue {
  readonly id: TutorialCueId;
  readonly step: TutorialStep;
  readonly speaker: CharacterId;
  readonly lines: readonly string[];
}

/**
 * The tutorial script. Step 6 has three cues: the first look at the grid, then one each time a
 * first Caught or a first Empty comes up. Step 7 is said at the first Stuck.
 */
export const TUTORIAL_SCRIPT: readonly TutorialCue[] = [
  {
    id: 'drive',
    step: 5,
    speaker: 'angler',
    lines: ['Over here at Village Pond! Open the map and drive down.'],
  },
  {
    id: 'firstCasts',
    step: 6,
    speaker: 'angler',
    lines: [
      'Pick a cell on the grid and cast.',
      `${SHORE.name} is close. ${MID.name} and ${DEEP.name} need a longer cable.`,
      `A cast cell stays murky for ${COOLDOWN_MINUTES} minutes, so move around.`,
    ],
  },
  {
    id: 'caught',
    step: 6,
    speaker: 'angler',
    lines: ['A catch! It rides in your hold until you sell it.'],
  },
  {
    id: 'empty',
    step: 6,
    speaker: 'angler',
    lines: ['Empty. Happens to all of us. Try another cell.'],
  },
  {
    id: 'strain',
    step: 7,
    speaker: 'angler',
    lines: [
      'Stuck! Something down there is too heavy.',
      'Almost, Heavy, Immovable: how far your magnet fell short.',
      'The marker keeps the spot. Come back with a stronger magnet.',
    ],
  },
  {
    id: 'sell',
    step: 8,
    speaker: 'angler',
    lines: ['That haul buys your first upgrade. Sell it to the merchant in Town.'],
  },
  {
    id: 'upgrade',
    step: 9,
    speaker: 'mechanic',
    lines: ['Magnet level 2 lifts heavier finds. Come see me in the workshop.'],
  },
  {
    id: 'museum',
    step: 10,
    speaker: 'curator',
    lines: ['Bring me your best find. Registered pieces go on the wall.'],
  },
];

/** The cue of an id. */
export function tutorialCue(id: TutorialCueId): TutorialCue {
  const cue = TUTORIAL_SCRIPT.find((candidate) => candidate.id === id);
  if (cue === undefined) throw new RangeError(`The tutorial has no cue ${id}.`);
  return cue;
}

export function isTutorialStep(value: unknown): value is TutorialStep {
  return (TUTORIAL_STEPS as readonly unknown[]).includes(value);
}
