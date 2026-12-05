import { besideRoad } from '../terrain/furniture.ts';
import { forwardOf, pointAlong, type Pose } from '../world-layout.ts';
import { JUNCTION_MOUTH_METERS } from './access.ts';
import type { Junction, JunctionRoad } from './junctions.ts';

/**
 * The direction signposts (presentation only, off chain): the `sign-direction` model is a
 * finger-post with three arms, and a finger-post belongs at a junction, never on a straight
 * stretch of road. Each junction gets as few posts as name every road leaving it; each post is
 * turned so every arm points along one of those roads and carries the name of the place the road
 * leads to (game data: the lakes and Town). The post stands on a corner of the junction, on the
 * verge of a road its side arms run along, past the junction's mouth (`access.ts`); the dressing
 * picks the first spot that is clear (`dressing.ts`), and the scene paints the names on the arms
 * (`scenes/world/SignpostLabels.tsx`). Pure.
 */

export type SignArm = 'top' | 'middle' | 'lowest';

/**
 * The arms of the model, by the turn of the way each one points from the post's heading (its
 * front, +Z): the top arm points along the model's +X, the middle one along -X, the lowest one
 * along -Z (`direction-sign.py`, report.md of the asset).
 */
export const SIGN_ARM_TURNS: Readonly<Record<SignArm, number>> = {
  top: Math.PI / 2,
  middle: -Math.PI / 2,
  lowest: Math.PI,
};

const ARMS: readonly SignArm[] = ['top', 'middle', 'lowest'];

/** An arm points along a road when their headings differ by at most this. */
export const ARM_TOLERANCE_RADIANS = (12 * Math.PI) / 180;
/** The post stands this far past the edge of the road it stands beside, in meters. */
export const SIGNPOST_SETBACK_METERS = 1.3;
/** The spots tried along a road for a post, from past the mouth of the junction, in meters. */
const SPOT_FIRST_METERS = JUNCTION_MOUTH_METERS + 1;
const SPOT_LAST_METERS = 26;
const SPOT_STEP_METERS = 0.5;

/** The difference of two headings, in [0, PI]. */
export function headingGap(a: number, b: number): number {
  const turn = Math.abs(a - b) % (Math.PI * 2);
  return turn > Math.PI ? Math.PI * 2 - turn : turn;
}

/** The arm of a planned post and the road it names. */
export interface PlannedArm {
  readonly arm: SignArm;
  readonly road: JunctionRoad;
}

/** One post of a junction: its heading and its arms. */
export interface SignpostPlan {
  readonly junction: Junction;
  readonly heading: number;
  /** The road the lowest arm points along (the post's back). */
  readonly stem: JunctionRoad;
  readonly arms: readonly PlannedArm[];
}

/** The road a heading points along, or undefined. */
function roadAlong(junction: Junction, heading: number): JunctionRoad | undefined {
  let best: { road: JunctionRoad; gap: number } | undefined;
  for (const road of junction.roads) {
    const gap = headingGap(road.heading, heading);
    if (gap <= ARM_TOLERANCE_RADIANS && (best === undefined || gap < best.gap))
      best = { road, gap };
  }
  return best?.road;
}

/** A post with its back along `stem`, if every one of its arms points along a road. */
function postFor(junction: Junction, stem: JunctionRoad): SignpostPlan | undefined {
  const heading = stem.heading - SIGN_ARM_TURNS.lowest;
  const arms: PlannedArm[] = [];
  for (const arm of ARMS) {
    const road = roadAlong(junction, heading + SIGN_ARM_TURNS[arm]);
    if (road === undefined) return undefined;
    arms.push({ arm, road });
  }
  return { junction, heading, stem, arms };
}

/**
 * The posts of a junction: as few as name every road leaving it. Of the posts naming the most
 * roads not yet named, the one whose back turns farthest from the posts chosen before is taken,
 * so two posts stand on opposite corners. A junction whose roads no post fits gets none.
 */
export function signpostPlans(junction: Junction): SignpostPlan[] {
  const candidates = junction.roads
    .map((road) => postFor(junction, road))
    .filter((plan): plan is SignpostPlan => plan !== undefined);
  const named = new Set<JunctionRoad>();
  const plans: SignpostPlan[] = [];
  for (;;) {
    let best: { plan: SignpostPlan; fresh: number; spread: number } | undefined;
    for (const plan of candidates) {
      if (plans.includes(plan)) continue;
      const fresh = new Set(plan.arms.map(({ road }) => road).filter((road) => !named.has(road)))
        .size;
      if (fresh === 0) continue;
      const spread = Math.min(
        Math.PI,
        ...plans.map((other) => headingGap(other.stem.heading, plan.stem.heading)),
      );
      if (
        best === undefined ||
        fresh > best.fresh ||
        (fresh === best.fresh && spread > best.spread + 1e-9)
      ) {
        best = { plan, fresh, spread };
      }
    }
    if (best === undefined) return plans;
    plans.push(best.plan);
    for (const { road } of best.plan.arms) named.add(road);
  }
}

/**
 * The spots a post may stand on, best first: on the verge of each road its side arms run along,
 * on the side its back points to (the corner between that road and the stem), from just past the
 * junction's mouth outward. Each spot faces the post's heading.
 */
export function signpostSpots(plan: SignpostPlan): Pose[] {
  const stem = forwardOf(plan.stem.heading);
  const beside = plan.arms
    .filter(({ arm }) => arm !== 'lowest')
    .map(({ road }) => road)
    .filter((road, index, roads) => roads.indexOf(road) === index);
  const spots: Pose[] = [];
  for (let meters = SPOT_FIRST_METERS; meters <= SPOT_LAST_METERS; meters += SPOT_STEP_METERS) {
    for (const road of beside) {
      const along = road.meters + road.direction * meters;
      const center = pointAlong(road.lakeId, along);
      const sides: readonly (1 | -1)[] = [1, -1];
      for (const side of sides) {
        const spot = besideRoad(road.lakeId, along, side, SIGNPOST_SETBACK_METERS);
        // Only the side toward the stem: the corner between this road and the stem road.
        const outward = { x: spot.x - center.x, z: spot.z - center.z };
        if (outward.x * stem.x + outward.z * stem.z <= 0) continue;
        spots.push({ x: spot.x, z: spot.z, heading: plan.heading });
      }
    }
  }
  return spots;
}

/** The names on a post's arms: the place each arm's road leads to. */
export function armLabels(plan: SignpostPlan): readonly { arm: SignArm; text: string }[] {
  return plan.arms.map(({ arm, road }) => ({ arm, text: road.leadsTo }));
}

/** A point in the frame of the model: X across its front, Y up, Z out of its front. */
export interface ModelPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * The label area of each arm board, in the model's frame (glTF axes, Y up), from the asset's
 * report (`direction-sign/report.md`, "Blank boards and label areas for the game"): the middle of
 * the area, the way the arm points, its size along the arm and up, and how far each face of the
 * board lies from the board's middle plane.
 */
export const SIGN_LABEL_AREAS: Readonly<
  Record<
    SignArm,
    {
      readonly center: ModelPoint;
      readonly along: ModelPoint;
      readonly width: number;
      readonly height: number;
      readonly face: number;
    }
  >
> = {
  top: {
    center: { x: 0.505, y: 2.215, z: 0 },
    along: { x: 1, y: 0, z: 0 },
    width: 0.62,
    height: 0.11,
    face: 0.014,
  },
  middle: {
    center: { x: -0.475, y: 2, z: 0 },
    along: { x: -1, y: 0, z: 0 },
    width: 0.56,
    height: 0.11,
    face: 0.014,
  },
  lowest: {
    center: { x: 0, y: 1.785, z: -0.445 },
    along: { x: 0, y: 0, z: -1 },
    width: 0.5,
    height: 0.11,
    face: 0.014,
  },
};

/** Paint stands off the board's face by this much, so it never flickers into the wood. */
const PAINT_OFFSET_METERS = 0.003;

/** A painted name on one face of an arm, in the world: its middle, right and up half sizes. */
export interface LabelQuad {
  readonly text: string;
  readonly arm: SignArm;
  readonly center: ModelPoint;
  /** Half the quad's width toward the reader's right, and its outward normal. */
  readonly right: ModelPoint;
  readonly normal: ModelPoint;
  readonly halfWidth: number;
  readonly halfHeight: number;
}

/** A model point at a pose (turned about +Y by `heading`, as `localToWorld` turns), scaled. */
function placeModelPoint(
  pose: { readonly x: number; readonly y: number; readonly z: number; readonly heading: number },
  point: ModelPoint,
  scale: number,
): ModelPoint {
  const cos = Math.cos(pose.heading);
  const sin = Math.sin(pose.heading);
  return {
    x: pose.x + (point.x * cos + point.z * sin) * scale,
    y: pose.y + point.y * scale,
    z: pose.z + (-point.x * sin + point.z * cos) * scale,
  };
}

/** A direction in the model's frame turned like the model. */
function turnDirection(heading: number, direction: ModelPoint): ModelPoint {
  return placeModelPoint({ x: 0, y: 0, z: 0, heading }, direction, 1);
}

/**
 * The quads of a post's names: on both faces of every arm, each reading left to right for
 * someone facing that side of the board.
 */
export function labelQuads(
  pose: { readonly x: number; readonly y: number; readonly z: number; readonly heading: number },
  scale: number,
  labels: readonly { readonly arm: SignArm; readonly text: string }[],
): LabelQuad[] {
  const quads: LabelQuad[] = [];
  for (const { arm, text } of labels) {
    const area = SIGN_LABEL_AREAS[arm];
    // The board's face normal: square to the arm, level.
    const across = { x: -area.along.z, y: 0, z: area.along.x };
    for (const side of [1, -1] as const) {
      const normal = { x: across.x * side, y: 0, z: across.z * side };
      const offset = (area.face + PAINT_OFFSET_METERS) * side;
      const center = {
        x: area.center.x + across.x * offset,
        y: area.center.y,
        z: area.center.z + across.z * offset,
      };
      // The reader faces -normal with +Y up: their right is up x normal.
      const right = { x: normal.z, y: 0, z: -normal.x };
      quads.push({
        text,
        arm,
        center: placeModelPoint(pose, center, scale),
        right: turnDirection(pose.heading, right),
        normal: turnDirection(pose.heading, normal),
        halfWidth: (area.width / 2) * scale,
        halfHeight: (area.height / 2) * scale,
      });
    }
  }
  return quads;
}
