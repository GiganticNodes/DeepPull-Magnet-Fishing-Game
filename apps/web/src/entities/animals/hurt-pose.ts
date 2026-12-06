import { Quat, type GraphNode } from 'playcanvas';

import type { HurtLeg } from '../../systems/wildlife/animal-hurt.ts';
import type { AnimalSpecies } from './species.ts';

/**
 * The look of a hurt animal, layered on the clip it plays (the shipped animals have only idle,
 * walk, and flee clips, plus the chicken's peck): head and neck low, ears back, tail tucked, the
 * favored leg held up and a nod of the head in step with the walk (a limp), legs pushing and
 * trembling while it struggles up, slack legs while it lies stunned, and a bird's wings
 * fluttering. Each frame the clips pose the skeleton afresh (`SlotClips.afterPose`), then these
 * turns are added on top, so nothing piles up and the animal returns to its clips the moment the
 * hurt is over.
 *
 * The turns are given in the animal's own frame (heading 0 faces +Z, +X is its left), not in each
 * bone's local axes, which differ from bone to bone: pitch turns about +X (a nose goes down, the
 * tip of a bone that hangs down swings back), yaw about +Y (a tip that points back swings to the
 * animal's right), roll about +Z, its nose to tail axis. Presentation only; it reads the hurt,
 * never game state (CLAUDE.md section 9).
 */

/** What the hurt asks of the pose this frame. Every amount runs from 0 to 1. */
export interface PoseInput {
  /** Head low, ears back, tail tucked. */
  cower: number;
  /** How badly it favors `leg`. */
  limp: number;
  leg: HurtLeg;
  /** Where the walk clip is in its loop, 0 to 1 (the nod and the lift follow it). */
  gait: number;
  /** True while it walks or runs (a limp nods); false standing (the paw stays up). */
  moving: boolean;
  /** Pushing itself up (the knock's getting up). */
  struggle: number;
  /** Lying stunned: slack legs. */
  down: number;
  /** The duck of the head right at the hit. */
  flinch: number;
  /** A bird's fluttering wings. */
  flutter: number;
  /** Seconds, for the trembles and the flutter. */
  time: number;
}

export function createPoseInput(): PoseInput {
  return {
    cower: 0,
    limp: 0,
    leg: 'fl',
    gait: 0,
    moving: false,
    struggle: 0,
    down: 0,
    flinch: 0,
    flutter: 0,
    time: 0,
  };
}

/** True when the input asks for no turn at all. */
export function isRestPose(input: PoseInput): boolean {
  return (
    input.cower <= 0 &&
    input.limp <= 0 &&
    input.struggle <= 0 &&
    input.down <= 0 &&
    input.flinch <= 0 &&
    input.flutter <= 0
  );
}

/** The bones of one limb, from the body out. */
type Limb = readonly [string, string, string];

/** The bones a species' hurt pose turns, and how much. */
export interface PoseRig {
  readonly bird: boolean;
  /** The bone the limp's hip hitch rolls (`hips`, or the bird's `body`). */
  readonly root: string;
  readonly neck: readonly string[];
  readonly head: string;
  readonly ears: readonly string[];
  readonly tail: readonly string[];
  /** Upper arm, forearm, hand of the front legs; thigh, shin, foot of the hind legs. */
  readonly front: { readonly L: Limb; readonly R: Limb };
  readonly hind: { readonly L: Limb; readonly R: Limb };
  /**
   * Degrees the first tail bone tucks down, and each next one uncurls (a dog's tail curled over
   * its back needs both: the root swings back and down, the curl straightens after it).
   */
  readonly tailTuck: number;
  readonly tailCurl: number;
  /** Scales of the leg turns and of the head and neck turns. */
  readonly legScale: number;
  readonly headScale: number;
  /** True for legs that splay out to the sides (the lizard): a sore leg lifts sideways. */
  readonly splayed: boolean;
}

const QUAD_FRONT = {
  L: ['upperarm.L', 'forearm.L', 'hand.L'],
  R: ['upperarm.R', 'forearm.R', 'hand.R'],
} as const;
const QUAD_HIND = {
  L: ['thigh.L', 'shin.L', 'foot.L'],
  R: ['thigh.R', 'shin.R', 'foot.R'],
} as const;
const BIRD_WINGS = {
  L: ['upperarm.L', 'forearm.L', 'hand.L'],
  R: ['upperarm.R', 'forearm.R', 'hand.R'],
} as const;
const BIRD_LEGS = {
  L: ['thigh.L', 'shin.L', 'tarsus.L'],
  R: ['thigh.R', 'shin.R', 'tarsus.R'],
} as const;

function tails(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `tail${index + 1}`);
}

function quadruped(
  tailCount: number,
  tailTuck: number,
  tailCurl: number,
  options: Partial<Pick<PoseRig, 'legScale' | 'headScale' | 'ears' | 'neck' | 'splayed'>> = {},
): PoseRig {
  return {
    bird: false,
    root: 'hips',
    neck: options.neck ?? ['neck1', 'neck2'],
    head: 'head',
    ears: options.ears ?? ['ear.L', 'ear.R'],
    tail: tails(tailCount),
    front: QUAD_FRONT,
    hind: QUAD_HIND,
    tailTuck,
    tailCurl,
    legScale: options.legScale ?? 1,
    headScale: options.headScale ?? 1,
    splayed: options.splayed ?? false,
  };
}

const BIRD: PoseRig = {
  bird: true,
  root: 'body',
  neck: ['neck1', 'neck2'],
  head: 'head',
  ears: [],
  tail: ['tail1'],
  front: BIRD_WINGS,
  hind: BIRD_LEGS,
  tailTuck: 0,
  tailCurl: 0,
  legScale: 0,
  headScale: 1,
  splayed: false,
};

/** The rig of every species (bone names from the shipped GLBs, `docs/style-guide-3d.md`). */
export const POSE_RIGS: Readonly<Record<AnimalSpecies, PoseRig>> = {
  // The dog's tail curls over its back: it drops and uncurls the most, to hang back and down.
  dog: quadruped(5, 125, 45),
  cat: quadruped(5, 45, 10),
  deer: quadruped(2, 25, 10),
  'mouse-deer': quadruped(2, 25, 10),
  'water-buffalo': quadruped(4, 15, 5, { legScale: 0.8, headScale: 0.8 }),
  macaque: quadruped(6, 35, 8, { neck: ['neck'], ears: [] }),
  // The lizard's legs splay out to the side: a sideways lift, no tuck of the long tail.
  'monitor-lizard': quadruped(6, 0, 0, { ears: [], legScale: 0.8, headScale: 0.6, splayed: true }),
  chicken: BIRD,
  duck: BIRD,
  eagle: BIRD,
  kingfisher: BIRD,
};

/** One bone's turn, degrees in the animal's frame. */
export interface BoneTurn {
  readonly bone: string;
  pitch: number;
  yaw: number;
  roll: number;
}

/** The turns of one rig, made once and reused every frame (no allocation per frame). */
export class HurtPose {
  readonly turns: readonly BoneTurn[];
  private readonly byBone: ReadonlyMap<string, BoneTurn>;

  constructor(rig: PoseRig) {
    const bones = [
      rig.root,
      ...rig.neck,
      rig.head,
      ...rig.ears,
      ...rig.tail,
      ...rig.front.L,
      ...rig.front.R,
      ...rig.hind.L,
      ...rig.hind.R,
    ];
    const turns = [...new Set(bones)].map((bone) => ({ bone, pitch: 0, yaw: 0, roll: 0 }));
    this.turns = turns;
    this.byBone = new Map(turns.map((turn) => [turn.bone, turn]));
  }

  /** The turn of `bone`, or undefined for a bone the rig does not move. */
  of(bone: string): BoneTurn | undefined {
    return this.byBone.get(bone);
  }

  reset(): void {
    for (const turn of this.turns) {
      turn.pitch = 0;
      turn.yaw = 0;
      turn.roll = 0;
    }
  }

  add(bone: string, pitch: number, roll = 0, yaw = 0): void {
    const turn = this.byBone.get(bone);
    if (turn === undefined) return;
    turn.pitch += pitch;
    turn.yaw += yaw;
    turn.roll += roll;
  }
}

const TAU = Math.PI * 2;

/** Trembles of the legs while it struggles up, hertz; the flutter of a bird's wings. */
const TREMBLE_HZ = 9;
const FLUTTER_HZ = 12;
/** Degrees a fluttering wing swings out from the body and lifts, at the top of a beat. */
const WING_SPREAD = 40;
const WING_LIFT = 35;

/**
 * Writes the turns of a hurt pose into `pose` (degrees in the animal's frame), from `input`.
 * Pure: the same input gives the same turns.
 */
export function hurtPose(rig: PoseRig, input: PoseInput, pose: HurtPose): HurtPose {
  pose.reset();
  const cower = clamp01(input.cower);
  const struggle = clamp01(input.struggle);
  const down = clamp01(input.down);
  const flinch = clamp01(input.flinch);
  const head = rig.headScale;
  const stride = Math.sin(TAU * input.gait);

  if (rig.bird) {
    // Hunched, head pulled in; the folded wings beat out from the body and up (a frantic
    // flutter), the tail fanning with them.
    const flutter = clamp01(input.flutter);
    pose.add(rig.neck[0] ?? rig.head, 18 * cower * head);
    pose.add(rig.head, (8 * cower + 10 * flinch) * head);
    const beat = 0.5 + 0.5 * Math.sin(TAU * FLUTTER_HZ * input.time);
    const open = flutter * (0.35 + 0.65 * beat);
    // The left wing points back from +X: out is a turn to the left (negative yaw), up a roll
    // that lifts +X (positive roll); the right wing mirrors it.
    pose.add(rig.front.L[0], 0, WING_LIFT * open, -WING_SPREAD * open);
    pose.add(rig.front.R[0], 0, -WING_LIFT * open, WING_SPREAD * open);
    pose.add(rig.tail[0] ?? rig.root, 12 * flutter * Math.sin(TAU * 7 * input.time));
    return pose;
  }

  // Head and neck low (lifted while it pushes itself up), a duck of the head at the hit.
  const [neckA, neckB] = rig.neck;
  if (neckA !== undefined) pose.add(neckA, (20 * cower + 12 * down - 14 * struggle) * head);
  if (neckB !== undefined) pose.add(neckB, 12 * cower * head);
  pose.add(rig.head, (10 * cower + 12 * flinch) * head);
  for (const ear of rig.ears) pose.add(ear, -45 * cower - 15 * flinch);
  // The tail tucked: the first bone down, the others uncurled after it (the curl goes first, so
  // a half lowered tail is a straight one held low, never a curl swung back).
  const tuck = Math.max(cower, down);
  const uncurl = Math.min(1, 1.5 * tuck);
  for (const [index, bone] of rig.tail.entries()) {
    pose.add(bone, -(index === 0 ? rig.tailTuck * tuck : rig.tailCurl * uncurl));
  }

  // The favored leg held up: all the time standing, more in step with the walk.
  const limp = clamp01(input.limp) * rig.legScale;
  if (limp > 0) {
    const lift = input.moving ? limp * (0.7 + 0.3 * stride) : limp * 0.9;
    const side = input.leg === 'fl' || input.leg === 'hl' ? 'L' : 'R';
    if (input.leg === 'fl' || input.leg === 'fr') {
      const [upper, fore, hand] = rig.front[side];
      if (rig.splayed) {
        // A splayed leg lifts out to the side, the forearm folding in under it.
        const out = side === 'L' ? 1 : -1;
        pose.add(upper, 0, 30 * out * lift);
        pose.add(fore, 0, -20 * out * lift);
      } else {
        // The elbow and the wrist bend: the forearm swings back and the paw hangs folded.
        pose.add(upper, 8 * lift);
        pose.add(fore, 45 * lift);
        pose.add(hand, 35 * lift);
      }
      // The head comes up as the sore leg takes the weight: a nod with every stride.
      if (input.moving) pose.add(rig.head, -9 * limp * stride * head);
    } else {
      const [thigh, shin, foot] = rig.hind[side];
      pose.add(thigh, -16 * lift);
      pose.add(shin, 30 * lift);
      pose.add(foot, -10 * lift);
      // The hip hitches up on the sore side with every stride.
      if (input.moving) pose.add(rig.root, 0, (side === 'L' ? 4 : -4) * limp * stride);
    }
  }

  // Getting up: the front legs reach and push, every leg trembles; slack legs while down.
  const legs = rig.legScale;
  if (struggle > 0) {
    const tremble = 5 * struggle * Math.sin(TAU * TREMBLE_HZ * input.time);
    for (const side of ['L', 'R'] as const) {
      const [upper, fore, hand] = rig.front[side];
      pose.add(upper, -16 * struggle * legs);
      pose.add(fore, -10 * struggle * legs);
      pose.add(hand, tremble * legs);
      const [thigh, shin] = rig.hind[side];
      pose.add(thigh, 6 * struggle * legs);
      pose.add(shin, -tremble * legs);
    }
  }
  if (down > 0) {
    for (const side of ['L', 'R'] as const) {
      const [, fore, hand] = rig.front[side];
      pose.add(fore, 12 * down * legs);
      pose.add(hand, 15 * down * legs);
      const [, shin, foot] = rig.hind[side];
      pose.add(shin, 12 * down * legs);
      pose.add(foot, 8 * down * legs);
    }
  }
  return pose;
}

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

// Scratch of `HurtPoser.apply`: one call at a time.
const FRAME_INVERSE = new Quat();
const PARENT = new Quat();
const PARENT_INVERSE = new Quat();
const TURN = new Quat();
const LOCAL = new Quat();

/**
 * Puts the turns of a `HurtPose` on the bones of one placed model, after its clips posed it.
 * `frame` is the entity the animal is placed and turned with (its heading, and its roll while
 * it lies knocked over); the turns are in its frame.
 */
export class HurtPoser {
  private readonly frame: GraphNode;
  private readonly bones: readonly (readonly [GraphNode, BoneTurn])[];

  constructor(frame: GraphNode, pose: HurtPose) {
    this.frame = frame;
    const bones: (readonly [GraphNode, BoneTurn])[] = [];
    for (const turn of pose.turns) {
      const node = frame.findByName(turn.bone);
      if (node !== null && node.parent !== null) bones.push([node, turn]);
    }
    this.bones = bones;
  }

  /** How many of the pose's bones the model has. */
  get count(): number {
    return this.bones.length;
  }

  /**
   * Turns each bone by its turn in the frame of the animal: with P its parent's rotation in that
   * frame and L its local rotation, the new local rotation is P⁻¹ R P L. Bones go parent first,
   * so a child reads its parent's turned rotation.
   */
  apply(): void {
    FRAME_INVERSE.copy(this.frame.getRotation()).invert();
    for (const [node, turn] of this.bones) {
      if (turn.pitch === 0 && turn.yaw === 0 && turn.roll === 0) continue;
      const parent = node.parent;
      if (parent === null) continue;
      PARENT.mul2(FRAME_INVERSE, parent.getRotation());
      PARENT_INVERSE.copy(PARENT).invert();
      TURN.setFromEulerAngles(turn.pitch, turn.yaw, turn.roll);
      LOCAL.mul2(PARENT_INVERSE, TURN).mul(PARENT).mul(node.getLocalRotation());
      node.setLocalRotation(LOCAL);
    }
  }
}
