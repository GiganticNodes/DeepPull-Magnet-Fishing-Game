import { SharedMesh } from '../../engine/scene/shared-mesh.ts';
import type { ScatterKind } from '../../systems/terrain/scatter.ts';
import type { ShoreKind } from '../../systems/terrain/shores.ts';
import { buildParts, standing, type Part, type PartsGeometry } from './low-poly.ts';

/**
 * The placeholder props of the region (PRD 15.3 group 2), modeled from a few primitives with
 * the proportions of the real things: a broadleaf tree is about 6 meters tall, a lamp post 5,
 * a fence 1.1. Origins sit at the base center and fronts face +Z (PRD 15.1), so a model from
 * the asset batches can replace each one in place. Trees have a second, much cheaper level for
 * distance (ADR 0003). The geometry is plain arrays (`low-poly.ts`); the meshes below build it
 * once per graphics device and are shared by every instance.
 */

const WOOD = 0x6b4f35;
const BARK_DARK = 0x5e4430;
const PALM_BARK = 0x8a7356;
const LEAF = [0x4f7d3a, 0x5c8c42, 0x46703a, 0x5a8a3e] as const;
const NEEDLE = [0x2f5a34, 0x36653a, 0x3d6e40] as const;
const FROND = [0x4c8a3a, 0x5d9a45] as const;
const STONE = [0x8a8479, 0x7f796f, 0x938d82] as const;
const METAL = 0x5a6064;
const METAL_DARK = 0x3d4245;
const SIGN_RED = 0xc23b2c;
const SIGN_WHITE = 0xf1eee6;
const SIGN_BACK = 0x8e9499;
const SYMBOL = 0x26292b;
const FENCE_POST = 0x7a5c3e;
const FENCE_RAIL = 0x8c6b48;
const REED = [0x7f9a4a, 0x6f8a42, 0x93a456] as const;
const REED_HEAD = 0x6b4b2e;
const LOG = 0x6a5139;
const CONCRETE = 0xa19f97;
const BOLLARD = 0x2f3336;

/** A broadleaf tree about 5.5 meters tall. */
function broadleafNear(): Part[] {
  return [
    standing('post', WOOD, [0, 0, 0], [0.32, 2.6, 0.32]),
    { shape: 'blob', color: LEAF[0], position: [0, 3.5, 0], scale: [3, 2.6, 3], jitter: 0.18 },
    { shape: 'blob', color: LEAF[1], position: [0.75, 3, 0.4], scale: [2, 1.8, 2], jitter: 0.2 },
    {
      shape: 'blob',
      color: LEAF[2],
      position: [-0.65, 3.2, -0.5],
      scale: [2.2, 2, 2.2],
      jitter: 0.2,
    },
    {
      shape: 'blob',
      color: LEAF[3],
      position: [0.1, 4.5, -0.2],
      scale: [1.8, 1.5, 1.8],
      jitter: 0.2,
    },
  ];
}

function broadleafFar(): Part[] {
  return [
    standing('stick', WOOD, [0, 0, 0], [0.4, 2.4, 0.4]),
    { shape: 'gem', color: LEAF[0], position: [0, 3.6, 0], scale: [3.4, 3.2, 3.4], jitter: 0.12 },
  ];
}

/** A conifer about 6.5 meters tall. */
function coniferNear(): Part[] {
  return [
    standing('post', BARK_DARK, [0, 0, 0], [0.3, 1.5, 0.3]),
    standing('cone', NEEDLE[0], [0, 1, 0], [3.2, 2.7, 3.2]),
    standing('cone', NEEDLE[1], [0, 2.4, 0], [2.5, 2.5, 2.5], { rotation: [0, 0.5, 0] }),
    standing('cone', NEEDLE[2], [0, 3.8, 0], [1.7, 2.6, 1.7]),
  ];
}

function coniferFar(): Part[] {
  return [
    standing('stick', BARK_DARK, [0, 0, 0], [0.35, 1.2, 0.35]),
    standing('spire', NEEDLE[1], [0, 0.8, 0], [3, 5.6, 3]),
  ];
}

/** A coconut palm about 5.5 meters tall, leaning a little. */
function palmNear(): Part[] {
  const top: readonly [number, number, number] = [0.5, 5.3, 0];
  const fronds: Part[] = [];
  const droop = 0.35;
  const length = 2.6;
  for (let index = 0; index < 6; index += 1) {
    const angle = (index / 6) * Math.PI * 2 + 0.3;
    const dx = Math.cos(droop) * Math.cos(angle);
    const dy = -Math.sin(droop);
    const dz = -Math.cos(droop) * Math.sin(angle);
    fronds.push({
      shape: 'wedge',
      color: FROND[index % 2] ?? FROND[0],
      position: [
        top[0] + (dx * length) / 2,
        top[1] + (dy * length) / 2,
        top[2] + (dz * length) / 2,
      ],
      rotation: [0, angle, -(Math.PI / 2 + droop)],
      scale: [0.9, length, 0.22],
    });
  }
  return [
    {
      shape: 'post',
      color: PALM_BARK,
      position: [0.06, 1.1, 0],
      rotation: [0, 0, -0.05],
      scale: [0.34, 2.3, 0.34],
    },
    {
      shape: 'post',
      color: 0x7d6a50,
      position: [0.22, 3, 0],
      rotation: [0, 0, -0.11],
      scale: [0.3, 1.8, 0.3],
    },
    {
      shape: 'post',
      color: PALM_BARK,
      position: [0.42, 4.5, 0],
      rotation: [0, 0, -0.17],
      scale: [0.27, 1.5, 0.27],
    },
    ...fronds,
  ];
}

function palmFar(): Part[] {
  return [
    {
      shape: 'stick',
      color: PALM_BARK,
      position: [0.2, 2.5, 0],
      rotation: [0, 0, -0.1],
      scale: [0.34, 5, 0.34],
    },
    { shape: 'gem', color: FROND[0], position: [0.5, 5.2, 0], scale: [4, 1.3, 4] },
  ];
}

function bush(): Part[] {
  return [
    { shape: 'blob', color: LEAF[1], position: [0, 0.5, 0], scale: [1.6, 1.1, 1.6], jitter: 0.22 },
    {
      shape: 'blob',
      color: LEAF[2],
      position: [0.5, 0.42, 0.3],
      scale: [1.2, 0.9, 1.1],
      jitter: 0.22,
    },
  ];
}

function rockSmall(): Part[] {
  return [
    {
      shape: 'stone',
      color: STONE[0],
      position: [0, 0.3, 0],
      scale: [1.1, 0.75, 0.95],
      jitter: 0.25,
    },
  ];
}

function rockLarge(): Part[] {
  return [
    {
      shape: 'stone',
      color: STONE[1],
      position: [0, 0.45, 0],
      scale: [1.6, 1.1, 1.3],
      jitter: 0.25,
    },
    {
      shape: 'stone',
      color: STONE[2],
      position: [0.55, 0.3, 0.4],
      scale: [0.9, 0.7, 0.8],
      jitter: 0.25,
    },
  ];
}

/** Both levels of each scattered kind; kinds without a far level draw the near one throughout. */
export interface PropLevels {
  readonly near: PartsGeometry;
  readonly far?: PartsGeometry;
}

export function buildScatterGeometries(): Readonly<Record<ScatterKind, PropLevels>> {
  return {
    broadleaf: { near: buildParts(broadleafNear(), { seed: 11 }), far: buildParts(broadleafFar()) },
    conifer: { near: buildParts(coniferNear()), far: buildParts(coniferFar()) },
    palm: { near: buildParts(palmNear()), far: buildParts(palmFar()) },
    bush: { near: buildParts(bush(), { seed: 7 }) },
    rockSmall: { near: buildParts(rockSmall(), { seed: 3 }) },
    rockLarge: { near: buildParts(rockLarge(), { seed: 5 }) },
  };
}

/** A fence panel 3 meters long along +Z: two posts and two rails. */
export function buildFenceGeometry(): PartsGeometry {
  return buildParts([
    standing('box', FENCE_POST, [0, 0, 0], [0.12, 1.1, 0.12]),
    standing('box', FENCE_POST, [0, 0, 3], [0.12, 1.1, 0.12]),
    standing('box', FENCE_RAIL, [0, 0.42, 1.5], [0.06, 0.1, 3]),
    standing('box', FENCE_RAIL, [0, 0.82, 1.5], [0.06, 0.1, 3]),
  ]);
}

/** Where the lamp of a lamp post hangs, relative to its base: over the road, along +Z. */
export const LAMP_HEAD: readonly [number, number, number] = [0, 4.85, 1.3];

/** A street lamp: a post with an arm over the road (+Z) and a housing. The glass is separate. */
export function buildLampPostGeometry(): PartsGeometry {
  return buildParts([
    standing('box', METAL_DARK, [0, 0, 0], [0.34, 0.4, 0.34]),
    standing('post', METAL, [0, 0.4, 0], [0.16, 4.9, 0.16]),
    standing('box', METAL, [0, 5.1, 0.65], [0.1, 0.1, 1.4]),
    standing('box', METAL_DARK, [0, 4.92, 1.3], [0.44, 0.16, 0.62]),
  ]);
}

/** The glass of a street lamp, lit at night by an emissive material. */
export function buildLampGlassGeometry(): PartsGeometry {
  return buildParts([standing('box', SIGN_WHITE, [0, 4.84, 1.3], [0.36, 0.08, 0.52])]);
}

/** A sign post with a face at about 2 meters, facing +Z. */
function signPost(): Part[] {
  return [standing('post', SIGN_BACK, [0, 0, 0], [0.09, 2.45, 0.09])];
}

const FACING_Z: readonly [number, number, number] = [Math.PI / 2, 0, 0];

/** The weight limit sign: a red ring with a lorry on white. No words (PRD 14, style guide). */
export function buildWeightSignGeometry(): PartsGeometry {
  const y = 2.05;
  return buildParts([
    ...signPost(),
    {
      shape: 'disc',
      color: SIGN_BACK,
      position: [0, y, 0.05],
      rotation: FACING_Z,
      scale: [0.68, 0.02, 0.68],
    },
    {
      shape: 'disc',
      color: SIGN_RED,
      position: [0, y, 0.075],
      rotation: FACING_Z,
      scale: [0.66, 0.03, 0.66],
    },
    {
      shape: 'disc',
      color: SIGN_WHITE,
      position: [0, y, 0.095],
      rotation: FACING_Z,
      scale: [0.5, 0.03, 0.5],
    },
    // The lorry: a cargo box, a cab, and two wheels.
    { shape: 'box', color: SYMBOL, position: [-0.04, y + 0.03, 0.115], scale: [0.2, 0.1, 0.02] },
    { shape: 'box', color: SYMBOL, position: [0.11, y + 0.01, 0.115], scale: [0.08, 0.07, 0.02] },
    { shape: 'box', color: SYMBOL, position: [-0.09, y - 0.05, 0.115], scale: [0.05, 0.05, 0.02] },
    { shape: 'box', color: SYMBOL, position: [0.1, y - 0.05, 0.115], scale: [0.05, 0.05, 0.02] },
  ]);
}

/** The narrow road warning: a red triangle with the road narrowing on white. */
export function buildNarrowSignGeometry(): PartsGeometry {
  const y = 2.08;
  const pointUp: readonly [number, number, number] = [-Math.PI / 2, 0, 0];
  return buildParts([
    ...signPost(),
    {
      shape: 'sliver',
      color: SIGN_BACK,
      position: [0, y, 0.05],
      rotation: pointUp,
      scale: [0.86, 0.02, 0.86],
    },
    {
      shape: 'sliver',
      color: SIGN_RED,
      position: [0, y, 0.075],
      rotation: pointUp,
      scale: [0.84, 0.03, 0.84],
    },
    {
      shape: 'sliver',
      color: SIGN_WHITE,
      position: [0, y, 0.095],
      rotation: pointUp,
      scale: [0.6, 0.03, 0.6],
    },
    // Two edges of the road closing in toward the top.
    {
      shape: 'box',
      color: SYMBOL,
      position: [-0.06, y - 0.02, 0.115],
      rotation: [0, 0, -0.32],
      scale: [0.03, 0.22, 0.02],
    },
    {
      shape: 'box',
      color: SYMBOL,
      position: [0.06, y - 0.02, 0.115],
      rotation: [0, 0, 0.32],
      scale: [0.03, 0.22, 0.02],
    },
  ]);
}

/**
 * The old bridge, in its own frame: origin at the middle of the span on the road surface, +Z
 * along the road toward Village Pond. The road mesh draws the planks of the deck; this adds the
 * girders, railings, piers, and abutments.
 */
export function buildBridgeGeometry(span: number, width: number): PartsGeometry {
  const half = span / 2;
  const edge = width / 2 + 0.15;
  const parts: Part[] = [
    standing('box', 0x6f5436, [0, -0.32, 0], [width + 0.4, 0.3, span + 2]),
    standing('box', 0x5b4630, [-edge, -0.75, 0], [0.35, 0.5, span + 3]),
    standing('box', 0x5b4630, [edge, -0.75, 0], [0.35, 0.5, span + 3]),
    // Railings: a top rail and a middle rail on each side.
    standing('box', FENCE_RAIL, [-edge, 0.95, 0], [0.09, 0.1, span + 1]),
    standing('box', FENCE_RAIL, [edge, 0.95, 0], [0.09, 0.1, span + 1]),
    standing('box', FENCE_RAIL, [-edge, 0.5, 0], [0.07, 0.08, span + 1]),
    standing('box', FENCE_RAIL, [edge, 0.5, 0], [0.07, 0.08, span + 1]),
    // Stone abutments at both ends and two piers in the creek.
    standing('box', STONE[0], [0, -2.2, -half - 1], [width + 2, 2.2, 3]),
    standing('box', STONE[0], [0, -2.2, half + 1], [width + 2, 2.2, 3]),
    standing('box', STONE[2], [0, -5, -span / 6], [width + 1, 4.3, 1.1]),
    standing('box', STONE[2], [0, -5, span / 6], [width + 1, 4.3, 1.1]),
    standing('box', 0x5b4630, [0, -1.05, -span / 6], [width + 1.4, 0.35, 0.6]),
    standing('box', 0x5b4630, [0, -1.05, span / 6], [width + 1.4, 0.35, 0.6]),
  ];
  for (let z = -half; z <= half + 0.01; z += 2.5) {
    parts.push(standing('box', FENCE_POST, [-edge, 0, z], [0.13, 1.08, 0.13]));
    parts.push(standing('box', FENCE_POST, [edge, 0, z], [0.13, 1.08, 0.13]));
  }
  return buildParts(parts);
}

/** The shore props: a clump of reeds, a stone, a fallen log, and a mooring bollard. */
export function buildShoreGeometries(): Readonly<Record<ShoreKind, PartsGeometry>> {
  const reeds: Part[] = [];
  const blades: readonly (readonly [number, number, number])[] = [
    [0, 0, 0],
    [0.25, 0.1, 0.18],
    [-0.22, -0.1, 0.12],
    [0.08, 0.2, -0.25],
    [-0.15, 0.05, -0.2],
  ];
  for (const [index, [x, lean, z]] of blades.entries()) {
    const height = 1.5 + (index % 3) * 0.35;
    reeds.push({
      shape: 'pyramid',
      color: REED[index % 3] ?? REED[0],
      position: [x, height / 2, z],
      rotation: [lean, index, -lean],
      scale: [0.09, height, 0.09],
    });
    if (index % 2 === 0) {
      reeds.push(standing('post', REED_HEAD, [x, height * 0.62, z], [0.07, 0.28, 0.07]));
    }
  }
  return {
    reed: buildParts(reeds),
    boulder: buildParts(rockLarge(), { seed: 21 }),
    log: buildParts([
      {
        shape: 'prism',
        color: LOG,
        position: [0, 0.22, 0],
        rotation: [Math.PI / 2, 0, 0],
        scale: [0.45, 3.2, 0.45],
      },
      {
        shape: 'post',
        color: BARK_DARK,
        position: [0.25, 0.35, 0.9],
        rotation: [0.3, 0, -0.9],
        scale: [0.12, 0.8, 0.12],
      },
    ]),
    bollard: buildParts([
      standing('prism', BOLLARD, [0, 0, 0], [0.28, 0.5, 0.28]),
      standing('prism', BOLLARD, [0, 0.5, 0], [0.38, 0.08, 0.38]),
    ]),
  };
}

/** A quay block one meter on each side, standing on its base; instances stretch it. */
export function buildQuayGeometry(): PartsGeometry {
  return buildParts([standing('box', CONCRETE, [0, 0, 0], [1, 1, 1])]);
}

/**
 * The placeholder meshes of the scattered kinds, both levels (a few hundred triangles each,
 * built when the world loads), shared by every visit.
 */
export const SCATTER_MESHES: Readonly<
  Record<ScatterKind, { readonly near: SharedMesh; readonly far: SharedMesh | undefined }>
> = (() => {
  const levels = buildScatterGeometries();
  const of = (kind: ScatterKind) => {
    const { near, far } = levels[kind];
    return {
      near: SharedMesh.fromArrays(`placeholder-${kind}`, () => near),
      far:
        far === undefined ? undefined : SharedMesh.fromArrays(`placeholder-${kind}-far`, () => far),
    };
  };
  return {
    broadleaf: of('broadleaf'),
    conifer: of('conifer'),
    palm: of('palm'),
    bush: of('bush'),
    rockSmall: of('rockSmall'),
    rockLarge: of('rockLarge'),
  };
})();

export const FENCE_MESH = SharedMesh.fromArrays('placeholder-fence', buildFenceGeometry);
export const LAMP_POST_MESH = SharedMesh.fromArrays('placeholder-lamp-post', buildLampPostGeometry);
export const LAMP_GLASS_MESH = SharedMesh.fromArrays(
  'placeholder-lamp-glass',
  buildLampGlassGeometry,
);
export const WEIGHT_SIGN_MESH = SharedMesh.fromArrays(
  'placeholder-weight-sign',
  buildWeightSignGeometry,
);
export const NARROW_SIGN_MESH = SharedMesh.fromArrays(
  'placeholder-narrow-sign',
  buildNarrowSignGeometry,
);
