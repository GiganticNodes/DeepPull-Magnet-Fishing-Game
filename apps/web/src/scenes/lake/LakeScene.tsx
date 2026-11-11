import {
  GRID_SIZE,
  ZONES,
  forLake,
  lakeById,
  type LakeId,
  type PerZone,
} from '@deeppull/game-data';
import { Canvas } from '@react-three/fiber';
import { Quaternion, Vector3 } from 'three';

import type { LineStage } from '../../systems/fishing-flow.ts';
import { useReducedMotion } from '../../systems/use-reduced-motion.ts';
import { MagnetLine, ROD_TIP } from './MagnetLine.tsx';
import { GEAR_COLORS, LAKE_PALETTES, type LakePalette } from './palette.ts';

export interface LakeSceneProps {
  readonly lakeId: LakeId;
  /** The stage of the cast. The fishing flow derives it from the transaction state. */
  readonly stage: LineStage;
  /** How hard a stuck object strains the line: 0 to 3. */
  readonly strain: 0 | 1 | 2 | 3;
  /** The cell the player aims at. */
  readonly target: { readonly column: number; readonly row: number } | undefined;
  /** Cells where other anglers cast just now, on the shared lake (public events). */
  readonly ripples?: readonly { readonly column: number; readonly row: number }[];
}

/** Another angler's cast: a ring on the water and a small boat beside it. */
function ForeignCast({ position }: { readonly position: readonly [number, number, number] }) {
  return (
    <group position={[position[0], 0, position[2]]}>
      <mesh rotation={FLAT} position={[0, 0.07, 0]}>
        <ringGeometry args={[0.5, 0.65, 20]} />
        <meshBasicMaterial color={GEAR_COLORS.ripple} transparent opacity={0.7} />
      </mesh>
      <mesh position={[0.9, 0.15, 0.4]} rotation={[0, 0.5, 0]}>
        <boxGeometry args={[0.9, 0.25, 0.4]} />
        <meshStandardMaterial color={GEAR_COLORS.jetty} flatShading />
      </mesh>
    </group>
  );
}

/** One lake cell is 2 meters wide: the lake is a 24 meter square around the origin. */
const CELL_METERS = 2;
const LAKE_METERS = GRID_SIZE * CELL_METERS;
const FLAT: readonly [number, number, number] = [-Math.PI / 2, 0, 0];
const CAMERA_POSITION: readonly [number, number, number] = [0, 13.5, 26];
const CAMERA_TARGET: readonly [number, number, number] = [0, 0, 1.5];

/** The foot of the rod on the jetty. */
const ROD_FOOT: readonly [number, number, number] = [0.5, 0.3, 13];

/** The center of a cell on the water. Row 0 is the far shore, row 11 the jetty side. */
function cellCenter(column: number, row: number): readonly [number, number, number] {
  const half = LAKE_METERS / 2;
  return [(column + 0.5) * CELL_METERS - half, 0, (row + 0.5) * CELL_METERS - half];
}

/** Position, rotation, and length of a thin bar between two points. */
function barBetween(
  from: readonly [number, number, number],
  to: readonly [number, number, number],
) {
  const start = new Vector3(...from);
  const direction = new Vector3(...to).sub(start);
  const length = direction.length();
  return {
    position: start.addScaledVector(direction, 0.5).toArray(),
    quaternion: new Quaternion().setFromUnitVectors(
      new Vector3(0, 1, 0),
      direction.divideScalar(length),
    ),
    length,
  };
}

const ROD = barBetween(ROD_FOOT, ROD_TIP);

/** Where the low poly scenery of the far bank stands: x, z, and height of each piece. */
const SCENERY: readonly (readonly [number, number, number])[] = [
  [-17, -15, 3.2],
  [-12, -17, 4.1],
  [-6, -16, 2.8],
  [1, -18, 3.6],
  [8, -16, 4.4],
  [14, -17, 3],
  [18, -13, 3.8],
  [-18, -8, 2.9],
  [18, -5, 3.3],
];

/** The water in its three zones, the bank around it, and the land behind. */
function Lakebed({ palette }: { readonly palette: LakePalette }) {
  const waters: PerZone<string> = [palette.shallows, palette.midwater, palette.depths];
  return (
    <>
      <mesh rotation={FLAT} position={[0, -0.08, 0]}>
        <planeGeometry args={[120, 120]} />
        <meshStandardMaterial color={palette.land} />
      </mesh>
      <mesh rotation={FLAT} position={[0, -0.04, 0]}>
        <planeGeometry args={[LAKE_METERS + 3, LAKE_METERS + 3]} />
        <meshStandardMaterial color={palette.bank} />
      </mesh>
      {ZONES.map((zone) => {
        // A zone is the square of all cells at least `minRing` cells from the shore.
        const side = (GRID_SIZE - 2 * zone.minRing) * CELL_METERS;
        return (
          <mesh key={zone.id} rotation={FLAT} position={[0, zone.id * 0.01, 0]}>
            <planeGeometry args={[side, side]} />
            <meshStandardMaterial color={waters[zone.id]} />
          </mesh>
        );
      })}
      <gridHelper
        args={[LAKE_METERS, GRID_SIZE, GEAR_COLORS.gridLine, GEAR_COLORS.gridLine]}
        position={[0, 0.04, 0]}
        material-transparent
        material-opacity={0.22}
      />
    </>
  );
}

/** The far bank: simple shapes in the colors of the lake. */
function Scenery({ palette }: { readonly palette: LakePalette }) {
  return (
    <>
      {SCENERY.map(([x, z, height]) => (
        <mesh key={`${x}:${z}`} position={[x, height / 2, z]}>
          <coneGeometry args={[height * 0.42, height, 6]} />
          <meshStandardMaterial color={palette.backdrop} flatShading />
        </mesh>
      ))}
    </>
  );
}

/** The jetty the angler stands on, with the rod. */
function Jetty() {
  return (
    <>
      <mesh position={[0, 0.12, 13.4]}>
        <boxGeometry args={[2.6, 0.3, 3.6]} />
        <meshStandardMaterial color={GEAR_COLORS.jetty} flatShading />
      </mesh>
      <mesh position={ROD.position} quaternion={ROD.quaternion}>
        <cylinderGeometry args={[0.04, 0.07, ROD.length, 6]} />
        <meshStandardMaterial color={GEAR_COLORS.rod} flatShading />
      </mesh>
    </>
  );
}

/**
 * A lake seen from the jetty: flat shaded primitives, the cell the player aims at, and the
 * magnet line. The scene shows public facts and the stage of the player's own cast; it holds
 * no game logic and knows nothing about what the lakebed hides.
 */
export function LakeScene({ lakeId, stage, strain, target, ripples = [] }: LakeSceneProps) {
  const palette = forLake(LAKE_PALETTES, lakeId);
  const reducedMotion = useReducedMotion();
  const aim = target === undefined ? undefined : cellCenter(target.column, target.row);

  return (
    <div className="dp-scene" role="img" aria-label={`The water of ${lakeById(lakeId).name}`}>
      <Canvas
        flat
        dpr={[1, 2]}
        camera={{ position: CAMERA_POSITION, fov: 40 }}
        onCreated={({ camera }) => {
          camera.lookAt(...CAMERA_TARGET);
        }}
      >
        <color attach="background" args={[palette.sky]} />
        <ambientLight intensity={1.5} />
        <directionalLight position={[9, 16, 7]} intensity={1.8} />
        <Lakebed palette={palette} />
        <Scenery palette={palette} />
        <Jetty />
        {aim === undefined ? null : (
          <mesh rotation={FLAT} position={[aim[0], 0.06, aim[2]]}>
            <ringGeometry args={[0.66, 0.92, 4, 1, Math.PI / 4]} />
            <meshBasicMaterial color={GEAR_COLORS.target} />
          </mesh>
        )}
        {ripples.map((ripple) => (
          <ForeignCast
            key={`${ripple.column}:${ripple.row}`}
            position={cellCenter(ripple.column, ripple.row)}
          />
        ))}
        <MagnetLine stage={stage} strain={strain} target={aim} reducedMotion={reducedMotion} />
      </Canvas>
    </div>
  );
}
