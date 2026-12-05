import { readFileSync } from 'node:fs';
import path from 'node:path';

import { LAKE_IDS, lakeById } from '@deeppull/game-data';
import { describe, expect, it } from 'vitest';

import { LOCATION_SLUGS, locationAvailable } from '../../assets/manifest.ts';
import { roadSigns } from '../terrain/furniture.ts';
import { clearOfTraffic } from '../traffic/corridors.ts';
import { TOWN_RADIUS_METERS, bridgeOf, forwardOf, pointAlong } from '../world-layout.ts';
import { junctionMouth } from './access.ts';
import { junctionSignposts, worldDressing } from './dressing.ts';
import { outlineGap } from './footing.ts';
import { roadJunctions } from './junctions.ts';
import { LAKE_DRESSING } from './lake-dressing.ts';
import { LOT_MODELS, roadsidePieces } from './roadside-lots.ts';
import {
  ARM_TOLERANCE_RADIANS,
  SIGN_ARM_TURNS,
  headingGap,
  labelQuads,
  signpostPlans,
} from './signposts.ts';

/**
 * The developer's report: "why is this sign on the roadside, things like this belong at a
 * junction". Finger-posts (`sign-direction`) stood on straight stretches at both ends of every
 * settlement and in two corners of Town's square, their arms pointing nowhere in particular. Now
 * they stand only at junctions, each arm along a road that leaves the junction and named for
 * where that road leads; the road signs stand where their rule applies.
 */

const PUBLIC = path.resolve(import.meta.dirname, '..', '..', '..', 'public');

/** A signpost belongs to a junction when it stands this close to its middle, in meters. */
const JUNCTION_SIGN_RADIUS_METERS = 30;

const posts = junctionSignposts();
const junctions = roadJunctions();

describe('the junctions', () => {
  it('are where the roads meet: the town crossroads, its four roads named by game data', () => {
    expect(junctions).toHaveLength(1);
    const [town] = junctions;
    if (town === undefined) throw new Error('No junction.');
    expect(Math.hypot(town.x, town.z)).toBeLessThan(1);
    expect(town.roads.map((road) => road.leadsTo).sort()).toEqual(
      LAKE_IDS.map((lakeId) => lakeById(lakeId).name).sort(),
    );
    // Village Pond north, Forest Lake east, City River south, Quarry Lake west.
    const headings = town.roads.map((road) => forwardOf(road.heading));
    expect(headings[0]?.z).toBeLessThan(-0.99);
    expect(headings[1]?.x).toBeGreaterThan(0.99);
    expect(headings[2]?.z).toBeGreaterThan(0.99);
    expect(headings[3]?.x).toBeLessThan(-0.99);
  });
});

describe('the direction signposts', () => {
  const signModels = worldDressing().filter((piece) => piece.model === 'sign-direction');

  it('stand nowhere but at a junction (none on a straight stretch of road)', () => {
    expect(posts.length).toBeGreaterThan(0);
    expect(signModels).toHaveLength(posts.length);
    for (const piece of signModels) {
      expect(posts.some((post) => post.piece === piece)).toBe(true);
      const near = Math.min(
        ...junctions.map((junction) => Math.hypot(piece.x - junction.x, piece.z - junction.z)),
      );
      expect(near, `signpost at ${piece.x.toFixed(1)}, ${piece.z.toFixed(1)}`).toBeLessThan(
        JUNCTION_SIGN_RADIUS_METERS,
      );
    }
    // The lots, the lake shores, and the locations place none of their own.
    expect(LOT_MODELS).not.toContain('sign-direction');
    const lotPieceModels: readonly string[] = roadsidePieces().map((piece) => piece.model);
    expect(lotPieceModels).not.toContain('sign-direction');
    for (const lakeId of LAKE_IDS) {
      expect(LAKE_DRESSING[lakeId].some((spot) => spot.model === 'sign-direction')).toBe(false);
    }
    for (const slug of LOCATION_SLUGS) {
      if (!locationAvailable(slug)) continue;
      const layout = readFileSync(path.join(PUBLIC, 'assets', 'locations', `${slug}.json`), 'utf8');
      expect(layout.includes('sign-direction'), slug).toBe(false);
    }
  });

  it('name every road leaving each junction, as few posts as it takes', () => {
    for (const junction of junctions) {
      const here = posts.filter((post) => post.junction === junction.id);
      expect(here.length).toBe(signpostPlans(junction).length);
      // Three arms each: a crossroads needs two posts, a T-junction one.
      expect(here.length).toBe(Math.ceil(junction.roads.length / 3));
      const named = new Set(here.flatMap((post) => post.labels.map((label) => label.text)));
      for (const road of junction.roads) expect(named.has(road.leadsTo), road.leadsTo).toBe(true);
    }
  });

  it('turn every arm along a road leaving the junction, named for where that road leads', () => {
    for (const post of posts) {
      const junction = junctions.find((candidate) => candidate.id === post.junction);
      if (junction === undefined) throw new Error(`No junction ${post.junction}.`);
      for (const { arm, text } of post.labels) {
        const heading = post.piece.heading + SIGN_ARM_TURNS[arm];
        const road = junction.roads.find((candidate) => candidate.leadsTo === text);
        if (road === undefined) throw new Error(`No road to ${text}.`);
        expect(headingGap(heading, road.heading), `${arm} arm to ${text}`).toBeLessThan(
          ARM_TOLERANCE_RADIANS,
        );
      }
    }
  });

  it('stand on a corner: off the carriageway and its shoulder, out of the junction mouth', () => {
    for (const post of posts) {
      const junction = junctions.find((candidate) => candidate.id === post.junction);
      if (junction === undefined) throw new Error(`No junction ${post.junction}.`);
      for (const point of post.piece.outline) {
        expect(clearOfTraffic(point.x, point.z, 0)).toBe(true);
      }
      expect(outlineGap(post.piece.outline, junctionMouth(junction))).toBeGreaterThan(0);
      // Two posts of one crossroads stand on opposite corners.
      const others = posts.filter((other) => other !== post && other.junction === post.junction);
      for (const other of others) {
        const a = { x: post.piece.x - junction.x, z: post.piece.z - junction.z };
        const b = { x: other.piece.x - junction.x, z: other.piece.z - junction.z };
        expect(a.x * b.x + a.z * b.z).toBeLessThan(0);
      }
    }
  });

  it('paint each name on both faces of its arm, out along the arm, readable from each side', () => {
    for (const post of posts) {
      const quads = labelQuads(post.piece, post.piece.scale, post.labels);
      expect(quads).toHaveLength(post.labels.length * 2);
      for (const quad of quads) {
        const arm = forwardOf(post.piece.heading + SIGN_ARM_TURNS[quad.arm]);
        const out = (quad.center.x - post.piece.x) * arm.x + (quad.center.z - post.piece.z) * arm.z;
        expect(out).toBeGreaterThan(0.3);
        expect(out).toBeLessThan(0.7);
        // Square to the arm, level, and read left to right: right = up x normal.
        expect(Math.abs(quad.normal.x * arm.x + quad.normal.z * arm.z)).toBeLessThan(1e-9);
        expect(quad.right.x).toBeCloseTo(quad.normal.z, 9);
        expect(quad.right.z).toBeCloseTo(-quad.normal.x, 9);
        expect(quad.center.y - post.piece.y).toBeGreaterThan(1.7);
        expect(quad.center.y - post.piece.y).toBeLessThan(2.3);
      }
      // The two faces of an arm look opposite ways.
      for (let index = 0; index < quads.length; index += 2) {
        const front = quads[index];
        const back = quads[index + 1];
        if (front === undefined || back === undefined) throw new Error('A face is missing.');
        expect(front.normal.x + back.normal.x).toBeCloseTo(0, 9);
        expect(front.normal.z + back.normal.z).toBeCloseTo(0, 9);
      }
    }
  });
});

describe('the road signs', () => {
  it('warn of the weight limit before each end of the bridge, facing the traffic toward it', () => {
    const bridge = bridgeOf(1);
    if (bridge === undefined) throw new Error('No bridge.');
    const weight = roadSigns().filter((sign) => sign.kind === 'weightLimit');
    expect(weight).toHaveLength(2);
    for (const [end, toward] of [
      [bridge.start, 1],
      [bridge.end, -1],
    ] as const) {
      const before = pointAlong(1, end - toward * 9);
      const sign = weight.find(
        (candidate) => Math.hypot(candidate.pose.x - before.x, candidate.pose.z - before.z) < 8,
      );
      expect(sign, `sign before the bridge end at ${end}`).toBeDefined();
      if (sign === undefined) continue;
      // Its face looks at the traffic coming toward the bridge.
      const traffic = forwardOf(pointAlong(1, end).heading + (toward > 0 ? 0 : Math.PI));
      const face = forwardOf(sign.pose.heading);
      expect(face.x * traffic.x + face.z * traffic.z).toBeLessThan(-0.95);
    }
  });

  it('warn of the narrow road before the Forest Lake road narrows, facing traffic from Town', () => {
    const narrow = roadSigns().filter((sign) => sign.kind === 'narrowRoad');
    expect(narrow).toHaveLength(1);
    const [sign] = narrow;
    if (sign === undefined) throw new Error('No narrow road sign.');
    // The road narrows over 30 m around the edge of Town (`world-layout.ts`).
    const narrowsFrom = TOWN_RADIUS_METERS - 15;
    const atSign = pointAlong(2, narrowsFrom - 9);
    expect(Math.hypot(sign.pose.x - atSign.x, sign.pose.z - atSign.z)).toBeLessThan(8);
    const traffic = forwardOf(pointAlong(2, narrowsFrom).heading);
    const face = forwardOf(sign.pose.heading);
    expect(face.x * traffic.x + face.z * traffic.z).toBeLessThan(-0.95);
  });
});
