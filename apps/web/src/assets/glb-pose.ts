import { MeshoptDecoder } from 'meshoptimizer/decoder';

import {
  identity,
  localMatrix,
  multiply,
  parseGlb,
  type GltfJson,
  type GltfNode,
  type Matrix,
} from './glb-geometry.ts';

/**
 * The joints of a model file posed by one of its clips, read without a graphics device: the
 * node hierarchy of the GLB with the clip's keys applied at a time (linear between keys, the
 * rotations normalized, step keys held). The checks that measure a clip against the game's rules
 * read the shipped file with it (where the swim clips put the head and the shoulders against the
 * water line, for one). Morph targets are not read.
 */

interface GltfAnimation {
  readonly name?: string;
  readonly channels: readonly {
    readonly sampler: number;
    readonly target: { readonly node?: number; readonly path: string };
  }[];
  readonly samplers: readonly {
    readonly input: number;
    readonly output: number;
    readonly interpolation?: string;
  }[];
}

/** A point of the model's space, in meters (+Y up, as the model stands under its placement). */
export interface JointPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** A posed clip: its length, and its joints at a time. */
export interface ClipPoser {
  /** The clip's length, in seconds. */
  readonly duration: number;
  /** Every named node of the model at `seconds` into the clip, by name. */
  pose(seconds: number): ReadonlyMap<string, JointPoint>;
}

/** The value of a sampler at `seconds`, `size` components per key. */
function sample(
  times: Float64Array,
  values: Float64Array,
  size: number,
  cubic: boolean,
  step: boolean,
  seconds: number,
): number[] {
  // A cubic spline stores an in tangent, the value, and an out tangent per key: the value only.
  const valueAt = (key: number) => {
    const start = cubic ? (key * 3 + 1) * size : key * size;
    return Array.from(values.subarray(start, start + size));
  };
  const last = times.length - 1;
  if (last < 0) return [];
  if (seconds <= (times[0] ?? 0)) return valueAt(0);
  if (seconds >= (times[last] ?? 0)) return valueAt(last);
  let key = 0;
  while (key < last && (times[key + 1] ?? Infinity) <= seconds) key += 1;
  const a = valueAt(key);
  if (step) return a;
  const b = valueAt(key + 1);
  const t0 = times[key] ?? 0;
  const t1 = times[key + 1] ?? t0;
  const share = t1 > t0 ? (seconds - t0) / (t1 - t0) : 0;
  if (size === 4) {
    // The shorter way round, then normalized: close enough to a slerp between dense keys.
    const dot = a.reduce((sum, value, index) => sum + value * (b[index] ?? 0), 0);
    const sign = dot < 0 ? -1 : 1;
    const mixed = a.map((value, index) => value + (sign * (b[index] ?? 0) - value) * share);
    const length = Math.hypot(...mixed) || 1;
    return mixed.map((value) => value / length);
  }
  return a.map((value, index) => value + ((b[index] ?? 0) - value) * share);
}

/** The clip `name` of a GLB file, ready to pose; throws when the file has no such clip. */
export async function glbClip(file: Uint8Array, name: string): Promise<ClipPoser> {
  await MeshoptDecoder.ready;
  const reader = parseGlb(file);
  const json = reader.json as GltfJson & { readonly animations?: readonly GltfAnimation[] };
  const clip = json.animations?.find((animation) => animation.name === name);
  if (clip === undefined) throw new RangeError(`The GLB has no clip ${name}.`);
  const nodes = json.nodes ?? [];
  const tracks = clip.channels.flatMap((channel) => {
    const sampler = clip.samplers[channel.sampler];
    const node = channel.target.node;
    if (sampler === undefined || node === undefined) return [];
    const input = reader.accessor(sampler.input);
    const output = reader.accessor(sampler.output);
    return [
      {
        node,
        path: channel.target.path,
        times: input.data,
        values: output.data,
        size: output.components,
        cubic: sampler.interpolation === 'CUBICSPLINE',
        step: sampler.interpolation === 'STEP',
      },
    ];
  });
  const duration = Math.max(0, ...tracks.map((track) => track.times.at(-1) ?? 0));
  const scene = json.scenes?.[json.scene ?? 0];
  const roots = scene?.nodes ?? [];

  return {
    duration,
    pose(seconds) {
      const posed = new Map<number, GltfNode>();
      for (const track of tracks) {
        const base = posed.get(track.node) ?? nodes[track.node] ?? {};
        const value = sample(
          track.times,
          track.values,
          track.size,
          track.cubic,
          track.step,
          seconds,
        );
        // glTF never animates a node that has a matrix: its keys replace its TRS.
        posed.set(track.node, { ...base, [track.path]: value });
      }
      const joints = new Map<string, JointPoint>();
      const visit = (index: number, parent: Matrix) => {
        const node = posed.get(index) ?? nodes[index];
        if (node === undefined) return;
        const matrix = multiply(parent, localMatrix(node));
        if (node.name !== undefined) {
          joints.set(node.name, { x: matrix[12] ?? 0, y: matrix[13] ?? 0, z: matrix[14] ?? 0 });
        }
        for (const child of node.children ?? []) visit(child, matrix);
      };
      for (const root of roots) visit(root, identity());
      return joints;
    },
  };
}
