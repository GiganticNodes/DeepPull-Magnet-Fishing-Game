import type { AnimalSpecies, SpeciesTraits } from '../../entities/animals/species.ts';
import type { HitOutcome, Knock } from './animal-knock.ts';
import { RECOVER_SECONDS, STUN_MAX_SECONDS, stunSeconds } from './animal-knock.ts';

/**
 * How hurt an animal is after a vehicle hit, and how it gets over it (presentation only, off
 * chain, never graphic). The knock (`animal-knock.ts`) plays the physical part: the stagger, or
 * the throw, the landing, lying stunned, and getting up. This module scales that by how hard the
 * hit was and plays the rest:
 *
 * - light (a bump that only staggers it): a flinch, a yelp, a startled run, a short limp;
 * - medium (knocked over): it lies a moment, struggles up with one failed try, and limps away
 *   for several seconds, head low and tail tucked;
 * - hard (knocked over hard): it stays down longer, whimpers, struggles up slowly with two
 *   failed tries, and limps away badly.
 *
 * Afterwards it stays wary of vehicles for a while. A bird flutters on the ground and then
 * flies off in unsteady hops instead of limping. Every stage is bounded, so an animal always
 * recovers: nothing here can leave a body on the road. Pure and allocation free; it reads only
 * public, local facts (the hit), never game state (CLAUDE.md section 9).
 */

export type HurtSeverity = 'light' | 'medium' | 'hard';

/**
 * The stages after the knock: `down` while the knock plays, a startled `run` (light hits, and a
 * bird's unsteady flight), a `limp`, then `wary` of vehicles, then `well` (no hurt left).
 */
export type HurtStage = 'down' | 'run' | 'limp' | 'wary' | 'well';

/** The four legs: front left, front right, hind left, hind right. */
export type HurtLeg = 'fl' | 'fr' | 'hl' | 'hr';

const LEGS: readonly HurtLeg[] = ['fl', 'fr', 'hl', 'hr'];

/** The species that fly off in unsteady hops instead of limping. */
export const BIRDS: ReadonlySet<AnimalSpecies> = new Set([
  'chicken',
  'duck',
  'kingfisher',
  'eagle',
]);

/** Thrown at least this fast (m/s), the hit is a hard one; slower throws are medium. */
export const HARD_LAUNCH_SPEED = 9;

/** How each severity plays out, seconds unless noted. */
export interface SeverityPlan {
  /** Lying stunned: at least this long, and this many times the knock's own stun. */
  readonly stunMin: number;
  readonly stunScale: number;
  /** Getting up, and the failed tries on the way. */
  readonly recover: number;
  readonly struggles: number;
  /** The startled run at full speed before the limp. */
  readonly run: number;
  /** The limp, its pace as a share of the walk, and how bad it looks (0 to 1). */
  readonly limp: number;
  readonly limpPace: number;
  readonly limpAmount: number;
  /** Wary of vehicles after the limp. */
  readonly wary: number;
  /** How far down the head and tail go (0 to 1). */
  readonly cower: number;
  /** Seconds between two whimpers, at least and at most; none when the range is empty. */
  readonly whimper: readonly [number, number];
}

export const SEVERITY_PLANS: Readonly<Record<HurtSeverity, SeverityPlan>> = {
  light: {
    stunMin: 0,
    stunScale: 1,
    recover: RECOVER_SECONDS,
    struggles: 0,
    run: 1.2,
    limp: 3,
    limpPace: 1.15,
    limpAmount: 0.45,
    wary: 15,
    cower: 0.55,
    whimper: [0, 0],
  },
  medium: {
    stunMin: 1.2,
    stunScale: 1,
    recover: 1.5,
    struggles: 1,
    run: 0,
    limp: 7,
    limpPace: 1.05,
    limpAmount: 0.75,
    wary: 30,
    cower: 0.85,
    whimper: [2.6, 4.6],
  },
  hard: {
    stunMin: 3,
    stunScale: 1.8,
    recover: 2.6,
    struggles: 2,
    run: 0,
    limp: 12,
    limpPace: 0.75,
    limpAmount: 1,
    wary: 45,
    cower: 1,
    whimper: [1.6, 3],
  },
};

/** The longest a stun can be, seconds (the hard plan's scale on the knock's longest). */
export const MAX_STUN_SECONDS = Math.min(5, STUN_MAX_SECONDS * SEVERITY_PLANS.hard.stunScale);

/** A bird's unsteady flight, seconds, by severity (it replaces the run and the limp). */
const BIRD_FLIGHT: Readonly<Record<HurtSeverity, number>> = { light: 1.4, medium: 2.4, hard: 3.2 };

/** A hurt older than this, seconds, is over whatever stage it is in: recovery always happens. */
export const HURT_MAX_SECONDS = 120;

/** The last share of the limp over which it fades out. */
const LIMP_FADE_SHARE = 0.35;

/**
 * How hard a hit was: a stagger or a brace is light; a throw is medium, or hard from
 * `HARD_LAUNCH_SPEED`. `none` stays undefined.
 */
export function severityOf(hit: Pick<HitOutcome, 'kind' | 'launch'>): HurtSeverity | undefined {
  switch (hit.kind) {
    case 'none':
      return undefined;
    case 'stagger':
    case 'brace':
      return 'light';
    case 'tumble':
      return hit.launch >= HARD_LAUNCH_SPEED ? 'hard' : 'medium';
  }
}

const RANK: Readonly<Record<HurtSeverity, number>> = { light: 0, medium: 1, hard: 2 };

/** The worse of two severities. */
export function worse(a: HurtSeverity, b: HurtSeverity | undefined): HurtSeverity {
  return b !== undefined && RANK[b] > RANK[a] ? b : a;
}

/** One animal's hurt. */
export interface Hurt {
  severity: HurtSeverity | undefined;
  stage: HurtStage;
  /** Seconds in the stage, and since the hit. */
  time: number;
  total: number;
  /** True for a bird (it flutters and flies off instead of limping). */
  bird: boolean;
  /** The leg it favors. */
  leg: HurtLeg;
  /** Seconds until the next whimper (Infinity for none). */
  whimperIn: number;
  /** Seconds of the flinch left (it starts at the hit). */
  flinch: number;
}

export function createHurt(): Hurt {
  return {
    severity: undefined,
    stage: 'well',
    time: 0,
    total: 0,
    bird: false,
    leg: 'fl',
    whimperIn: Number.POSITIVE_INFINITY,
    flinch: 0,
  };
}

/** How long a flinch lasts at the hit, seconds. */
export const FLINCH_SECONDS = 0.45;

/**
 * Starts (or worsens) the hurt of an animal hit at `severity`: a new hit never makes it less
 * hurt than it is. `random` gives [0, 1) and picks the leg it favors.
 */
export function startHurt(
  hurt: Hurt,
  species: AnimalSpecies,
  severity: HurtSeverity,
  random: () => number,
): void {
  const active = hurt.stage !== 'well' && hurt.stage !== 'wary';
  const next = active ? worse(severity, hurt.severity) : severity;
  if (!active || hurt.severity === undefined) {
    hurt.leg = LEGS[Math.min(LEGS.length - 1, Math.floor(random() * LEGS.length))] ?? 'fl';
  }
  hurt.severity = next;
  hurt.bird = BIRDS.has(species);
  hurt.stage = 'down';
  hurt.time = 0;
  hurt.total = 0;
  hurt.flinch = FLINCH_SECONDS;
  hurt.whimperIn = firstWhimper(next, hurt.bird, random);
}

function firstWhimper(severity: HurtSeverity, bird: boolean, random: () => number): number {
  const [low, high] = SEVERITY_PLANS[severity].whimper;
  if (high <= 0) return Number.POSITIVE_INFINITY;
  // A hard hit whimpers while it still lies down; a medium one once it is up; a bird calls in
  // distress soon after it takes off (its flight is short).
  if (bird) return (severity === 'hard' ? 1 : 0.6) + random() * 0.6;
  return severity === 'hard' ? 1 + random() * 0.8 : low + (high - low) * random();
}

/**
 * Sets the knock's stun, getting up, and failed tries by the severity (after `startKnock`). The
 * knock's own stun grows with the throw; a harder hit keeps it down longer, never past
 * `MAX_STUN_SECONDS`.
 */
export function shapeKnock(knock: Knock, severity: HurtSeverity): void {
  const plan = SEVERITY_PLANS[severity];
  if (knock.phase === 'stagger') return;
  const own = knock.stun > 0 ? knock.stun : stunSeconds(knock.launch);
  knock.stun = Math.min(MAX_STUN_SECONDS, Math.max(plan.stunMin, own * plan.stunScale));
  knock.recover = plan.recover;
  knock.struggles = plan.struggles;
}

/** The knock ended: the animal is on its feet and the hurt goes on from there. */
export function hurtUp(hurt: Hurt): void {
  if (hurt.severity === undefined || hurt.stage !== 'down') return;
  const plan = SEVERITY_PLANS[hurt.severity];
  hurt.stage = hurt.bird || plan.run > 0 ? 'run' : 'limp';
  hurt.time = 0;
}

/** Seconds the run stage lasts for this hurt. */
export function runSeconds(hurt: Pick<Hurt, 'severity' | 'bird'>): number {
  if (hurt.severity === undefined) return 0;
  return hurt.bird ? BIRD_FLIGHT[hurt.severity] : SEVERITY_PLANS[hurt.severity].run;
}

/** Seconds the limp lasts for this hurt (none for a bird). */
export function limpSeconds(hurt: Pick<Hurt, 'severity' | 'bird'>): number {
  if (hurt.severity === undefined || hurt.bird) return 0;
  return SEVERITY_PLANS[hurt.severity].limp;
}

/** What a step of the hurt reports (bits): it whimpers, it starts limping, it is well again. */
export const HURT_WHIMPER = 1;
export const HURT_LIMP = 2;
export const HURT_WELL = 4;

/**
 * Advances the hurt by `delta` seconds. The `down` stage waits for the knock (`hurtUp`), except
 * that a hurt older than `HURT_MAX_SECONDS` ends whatever it is doing. Returns the events of the
 * step (`HURT_WHIMPER`, `HURT_LIMP`, `HURT_WELL`).
 */
export function stepHurt(hurt: Hurt, delta: number, random: () => number): number {
  if (hurt.severity === undefined || hurt.stage === 'well') return 0;
  const step = Math.max(0, Number.isFinite(delta) ? delta : 0);
  const plan = SEVERITY_PLANS[hurt.severity];
  let events = 0;
  hurt.time += step;
  hurt.total += step;
  hurt.flinch = Math.max(0, hurt.flinch - step);
  if (hurt.total >= HURT_MAX_SECONDS) {
    clearHurt(hurt);
    return HURT_WELL;
  }
  // Whimpers while it is down (hard hits), on its run or a bird's flight, and while it limps.
  const whimpering =
    (hurt.stage === 'down' && hurt.severity === 'hard') ||
    hurt.stage === 'limp' ||
    hurt.stage === 'run';
  if (whimpering && Number.isFinite(hurt.whimperIn)) {
    hurt.whimperIn -= step;
    if (hurt.whimperIn <= 0) {
      events |= HURT_WHIMPER;
      const [low, high] = plan.whimper;
      // Fewer whimpers as the limp fades.
      const fading = hurt.stage === 'limp' ? limpFade(hurt) : 1;
      hurt.whimperIn = (low + (high - low) * random()) / Math.max(0.35, fading);
    }
  }
  if (hurt.stage === 'run' && hurt.time >= runSeconds(hurt)) {
    hurt.time = 0;
    if (limpSeconds(hurt) > 0) {
      hurt.stage = 'limp';
      events |= HURT_LIMP;
    } else {
      hurt.stage = 'wary';
    }
  }
  if (hurt.stage === 'limp' && hurt.time >= limpSeconds(hurt)) {
    hurt.stage = 'wary';
    hurt.time = 0;
  }
  if (hurt.stage === 'wary' && hurt.time >= plan.wary) {
    clearHurt(hurt);
    events |= HURT_WELL;
  }
  return events;
}

/** Forgets the hurt (it left the scene, or it is over). */
export function clearHurt(hurt: Hurt): void {
  hurt.severity = undefined;
  hurt.stage = 'well';
  hurt.time = 0;
  hurt.total = 0;
  hurt.flinch = 0;
  hurt.whimperIn = Number.POSITIVE_INFINITY;
}

/** 1 through most of the limp, falling to 0 over its last `LIMP_FADE_SHARE`. */
export function limpFade(hurt: Pick<Hurt, 'stage' | 'time' | 'severity' | 'bird'>): number {
  if (hurt.stage !== 'limp') return 0;
  const length = limpSeconds(hurt);
  if (length <= 0) return 0;
  const left = 1 - hurt.time / length;
  return Math.max(0, Math.min(1, left / LIMP_FADE_SHARE));
}

/** How badly it limps now, 0 to 1. */
export function limpAmount(hurt: Hurt): number {
  if (hurt.severity === undefined || hurt.bird) return 0;
  const plan = SEVERITY_PLANS[hurt.severity];
  if (hurt.stage === 'limp') return plan.limpAmount * limpFade(hurt);
  // A light hit limps a little already on its startled run; any hit favors the leg as it rises.
  if (hurt.stage === 'run') return plan.limpAmount * 0.4;
  return 0;
}

/**
 * How cowed it looks now, 0 to 1 (head low, ears back, tail tucked): full while down, on the
 * run, and through most of the limp, fading with the limp, and a little left while wary.
 */
export function cowerAmount(hurt: Hurt): number {
  if (hurt.severity === undefined) return 0;
  const plan = SEVERITY_PLANS[hurt.severity];
  const flinch = hurt.flinch > 0 ? 1 : 0;
  switch (hurt.stage) {
    case 'down':
    case 'run':
      return Math.max(plan.cower, flinch);
    case 'limp':
      return plan.cower * (0.3 + 0.7 * limpFade(hurt));
    case 'wary': {
      const left = Math.max(0, 1 - hurt.time / Math.min(6, plan.wary));
      return plan.cower * 0.3 * left;
    }
    case 'well':
      return 0;
  }
}

/** The share of its pace a hurt animal keeps (the limp's pace over its walk). */
export function hurtPace(
  hurt: Hurt,
  traits: Pick<SpeciesTraits, 'walkSpeed' | 'fleeSpeed'>,
): {
  readonly walk: number;
  readonly flee: number;
} {
  if (hurt.severity === undefined || hurt.stage !== 'limp' || hurt.bird) {
    return { walk: traits.walkSpeed, flee: traits.fleeSpeed };
  }
  const plan = SEVERITY_PLANS[hurt.severity];
  const fade = limpFade(hurt);
  const limping = traits.walkSpeed * plan.limpPace;
  // Back to its own pace as the limp fades.
  const flee = limping + (traits.fleeSpeed - limping) * (1 - fade) * 0.5;
  return { walk: Math.min(traits.walkSpeed, limping), flee: Math.max(limping, flee) };
}

/** A hurt animal flees from a vehicle this much farther away than a calm one. */
export const WARY_REACH_SCALE = 1.6;
/** And from a vehicle that only creeps this fast, m/s (a calm one ignores under 1.5 m/s). */
export const WARY_VEHICLE_SPEED = 0.4;

/** True while the animal is wary of vehicles: from the hit until it is well again. */
export function isWary(hurt: Pick<Hurt, 'severity' | 'stage'>): boolean {
  return hurt.severity !== undefined && hurt.stage !== 'well';
}

/**
 * The height (meters) of a bird's unsteady flight now: irregular hops whose height swings
 * between flaps, over `runSeconds`; 0 for a mammal or after the run. `hop` is the species'
 * startle hop in meters.
 */
export function flightLift(hurt: Pick<Hurt, 'stage' | 'time' | 'bird' | 'severity'>, hop: number) {
  if (!hurt.bird || hurt.stage !== 'run' || hop <= 0) return 0;
  const length = runSeconds(hurt);
  if (length <= 0 || hurt.time >= length) return 0;
  // Hops of about 0.42 s with heights that wander, lower at the end (it settles).
  const hops = hurt.time / 0.42;
  const arc = Math.abs(Math.sin(Math.PI * hops));
  const wander = 0.65 + 0.35 * Math.sin(hops * 2.3 + 0.7) * Math.sin(hops * 0.9);
  const settle = 1 - Math.max(0, (hurt.time / length - 0.7) / 0.3);
  return hop * 1.8 * arc * wander * settle;
}

/** The sideways wobble of a bird's unsteady flight, radians. */
export function flightWobble(hurt: Pick<Hurt, 'stage' | 'time' | 'bird'>): number {
  if (!hurt.bird || hurt.stage !== 'run') return 0;
  return 0.22 * Math.sin(hurt.time * 7.3) * Math.sin(hurt.time * 2.1 + 0.4);
}

/** How hard a bird flutters its wings now, 0 to 1 (down, struggling up, and in its flight). */
export function flutterAmount(hurt: Pick<Hurt, 'stage' | 'time' | 'bird' | 'severity'>): number {
  if (!hurt.bird || hurt.severity === undefined) return 0;
  if (hurt.stage === 'down') return 1;
  if (hurt.stage === 'run') {
    const length = runSeconds(hurt);
    return length > 0 ? Math.max(0.3, 1 - hurt.time / length) : 0;
  }
  return 0;
}
