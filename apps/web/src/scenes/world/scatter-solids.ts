import { playerState } from '../../entities/player/player-state.ts';
import type { PhysicsApi } from '../../engine/physics/physics-context.ts';
import { solidGroups } from '../../systems/collision/collision-groups.ts';
import { placeSolid } from '../../systems/collision/solid-placement.ts';
import {
  ReachGate,
  farthestReach,
  keepSolid,
  solidFocuses,
  type Focus,
} from '../../systems/collision/solid-reach.ts';
import { SCATTER_SOLIDS } from '../../systems/collision/solid-rules.ts';
import type { SolidShape } from '../../systems/collision/solid-shapes.ts';
import { vehicleTelemetry } from '../../systems/driving/telemetry.ts';
import { chunkDistance } from '../../systems/terrain/chunks.ts';
import { SCATTER_KINDS, SCATTER_STRIDE, type ScatterKind } from '../../systems/terrain/scatter.ts';
import type { TerrainChunk } from '../../systems/terrain/terrain-chunk.ts';
import { buildScatterGeometries } from './prop-geometries.ts';
import type { KindModel } from './scatter-field.ts';
import { SolidSet, measuredShape, meshGeometry } from './solid-colliders.ts';

/** The places around which props collide now: the player on foot and the vehicle. */
export function currentFocuses(): Focus[] {
  return solidFocuses({ player: playerState, vehicle: vehicleTelemetry });
}

/** The placeholder geometry of each scattered kind, built once when first needed. */
let placeholders: ReturnType<typeof buildScatterGeometries> | undefined;

function placeholderOf(kind: ScatterKind) {
  placeholders ??= buildScatterGeometries();
  return placeholders[kind].near;
}

/**
 * Colliders for the trees and rocks scattered on the terrain (`ScatterField` draws them), only
 * around the player and the vehicle (`systems/collision/solid-reach.ts`): each prop near
 * enough gets the collider its kind's rule measures from the model it is drawn with (the
 * asset's finest level, or the placeholder), and loses it again once far. Bushes stay passable.
 * Only props the quality preset draws collide, so nothing invisible stops the vehicle.
 */
export class ScatterSolids {
  private readonly set: SolidSet;
  private readonly gate = new ReachGate();
  private readonly shapes = new Map<ScatterKind, SolidShape | null>();
  private models: Readonly<Record<ScatterKind, KindModel>> | undefined;

  constructor(physics: PhysicsApi) {
    this.set = new SolidSet(physics);
  }

  /** Colliders held now, for tests and the overlay. */
  get size(): number {
    return this.set.size;
  }

  /** The models the scatter draws now; new models measure their shapes again. */
  setModels(models: Readonly<Record<ScatterKind, KindModel>>): void {
    if (models === this.models) return;
    this.models = models;
    this.shapes.clear();
    this.set.clear();
    this.gate.reset();
  }

  private shapeOf(kind: ScatterKind): SolidShape | undefined {
    const known = this.shapes.get(kind);
    if (known !== undefined) return known ?? undefined;
    const rule = SCATTER_SOLIDS[kind];
    const model = this.models?.[kind];
    let shape: SolidShape | undefined;
    if (rule !== undefined) {
      const finest = model?.material === undefined ? undefined : model.levels[0];
      shape =
        finest === undefined
          ? measuredShape(placeholderOf(kind), rule, () => ({
              positions: placeholderOf(kind).positions,
            }))
          : measuredShape(finest, rule, () => meshGeometry(finest));
    }
    this.shapes.set(kind, shape ?? null);
    return shape;
  }

  /**
   * Makes and frees colliders for the focuses now. Cheap when nothing moved: it looks again
   * only when a focus moved a few meters, the loaded chunks changed, or a moment passed.
   */
  update(chunks: () => Iterable<TerrainChunk>, version: number, density: number, now: number) {
    // Until the scatter draws, nothing stands there to collide with.
    if (this.models === undefined) return;
    const focuses = currentFocuses();
    if (!this.gate.due(focuses, version + density, now)) return;
    if (focuses.length === 0) {
      this.set.clear();
      return;
    }
    const farthest = farthestReach(focuses);
    const kept = new Set<string>();
    for (const chunk of chunks()) {
      if (
        !focuses.some(
          (focus) => chunkDistance(chunk.column, chunk.row, focus.x, focus.z) <= farthest,
        )
      ) {
        continue;
      }
      for (const kind of SCATTER_KINDS) {
        const rule = SCATTER_SOLIDS[kind];
        if (rule === undefined) continue;
        const shape = this.shapeOf(kind);
        if (shape === undefined) continue;
        const props = chunk.scatter[kind];
        for (let offset = 0; offset < props.length; offset += SCATTER_STRIDE) {
          if ((props[offset + 5] ?? 1) >= density) continue;
          const x = props[offset] ?? 0;
          const z = props[offset + 2] ?? 0;
          const key = `${kind}:${chunk.column}:${chunk.row}:${offset}`;
          if (!keepSolid(focuses, x, z, this.set.has(key))) continue;
          kept.add(key);
          if (this.set.has(key)) continue;
          const solid = placeSolid(shape, {
            x,
            y: props[offset + 1] ?? 0,
            z,
            yaw: props[offset + 3] ?? 0,
            scale: props[offset + 4] ?? 1,
          });
          if (solid !== undefined) this.set.add(key, solid, solidGroups(rule.size));
        }
      }
    }
    this.set.retain((key) => kept.has(key));
  }

  /** Frees every collider; the next update makes them again. */
  dispose(): void {
    this.set.clear();
    this.gate.reset();
  }
}
