import { describe, expect, it } from 'vitest';

import {
  BRIDGE_CREEK,
  GRID_SIZE,
  LAKE_FRAME,
  LAKE_IDS,
  LOCATION_SLUGS,
  NARROW_ROAD_METERS,
  WIDE_ROAD_METERS,
  isLocationSlug,
  lakeLocationSlug,
  lakeOfLocation,
  landingRoadWidth,
  locationFrameKind,
  parseShippedLocation,
  pointInPolygon,
  polygonContainsSquare,
  segmentsCross,
  validateLocationLayout,
  type LayoutContext,
  type LocationSlug,
  type Point2,
} from '../src/index.ts';

const FOLDERS: Record<string, string> = {
  'A-001': 'village-pond-jetty',
  'A-003': 'old-weight-limited-pond-bridge',
  'A-008': 'broadleaf-tree',
  'A-011': 'reed-and-cattail-clump',
  'C-192': 'duck',
};

const context: LayoutContext = { assetSlugOf: (id) => FOLDERS[id] };

const OUTLINE: Point2[] = [
  [-30, -30],
  [30, -30],
  [30, 30],
  [-30, 30],
];

function lakeLayout(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    location: 'village-pond',
    lakeId: 1,
    frame: 'lake-site',
    units: 'm',
    ground: 'village-pond',
    water: { level: -0.5, outline: [...OUTLINE, OUTLINE[0]] },
    fishingSpot: { across: 0, toward: -20 },
    placements: [
      {
        asset: 'A-001',
        slug: 'village-pond-jetty',
        across: -5,
        up: -1.37,
        toward: -21.12,
        rotationY: 3.1416,
        scale: 1,
        note: 'jetty beside the fishing spot',
      },
      {
        asset: 'A-008',
        slug: 'broadleaf-tree',
        across: 28,
        up: 0,
        toward: 25,
        rotationY: 1,
        scale: 1.08,
      },
    ],
    ...overrides,
  };
}

function errorsOf(raw: unknown, slug: LocationSlug = 'village-pond'): string[] {
  return validateLocationLayout(raw, slug, context)
    .issues.filter((issue) => issue.severity === 'error')
    .map((issue) => `${issue.path} ${issue.message}`);
}

function placementAt(across: number, toward: number, extra: Record<string, unknown> = {}) {
  return lakeLayout({
    placements: [
      { asset: 'C-192', slug: 'duck', across, up: 0, toward, rotationY: 0, scale: 1, ...extra },
    ],
  });
}

const BRIDGE_LAYOUT = {
  location: 'bridge-creek',
  lakeId: null,
  frame: 'bridge-span',
  units: 'm',
  ground: 'bridge-creek',
  water: {
    level: -2.25,
    outline: [
      [-60, -4],
      [60, -4],
      [60, 4],
      [-60, 4],
    ],
  },
  placements: [
    {
      asset: 'A-003',
      slug: 'old-weight-limited-pond-bridge',
      across: 0,
      up: 0,
      toward: 0,
      rotationY: 0,
      scale: 1,
    },
  ],
};

describe('the locations', () => {
  it('name the four lakes and the creek, each with the frame it is anchored in', () => {
    expect(LOCATION_SLUGS).toHaveLength(5);
    for (const lakeId of LAKE_IDS) {
      const slug = lakeLocationSlug(lakeId);
      expect(lakeOfLocation(slug)).toBe(lakeId);
      expect(locationFrameKind(slug)).toBe('lake-site');
    }
    expect(lakeOfLocation(BRIDGE_CREEK)).toBeUndefined();
    expect(locationFrameKind(BRIDGE_CREEK)).toBe('bridge-span');
    expect(isLocationSlug('quarry-lake')).toBe(true);
    expect(isLocationSlug('town')).toBe(false);
  });

  it('share the numbers of the lake site frame with the fishing grid', () => {
    expect(LAKE_FRAME.coreHalf).toBe((GRID_SIZE * 3) / 2);
    expect(LAKE_FRAME.landingToward).toBe(-32);
    expect(LAKE_FRAME.areaRadius).toBe(75);
    expect(LAKE_FRAME.waterLevel).toBe(-0.5);
    // Forest Lake has the narrow forest track, every other lake the wide road.
    expect(landingRoadWidth(2)).toBe(NARROW_ROAD_METERS);
    for (const lakeId of [1, 3, 4] as const)
      expect(landingRoadWidth(lakeId)).toBe(WIDE_ROAD_METERS);
  });
});

describe('validateLocationLayout', () => {
  it('accepts a contract layout and normalizes it (closing point and notes dropped)', () => {
    const { layout, issues } = validateLocationLayout(lakeLayout(), 'village-pond', context);
    expect(issues).toEqual([]);
    expect(layout?.water.outline).toEqual(OUTLINE);
    expect(layout?.placements[0]).toEqual({
      asset: 'A-001',
      slug: 'village-pond-jetty',
      across: -5,
      up: -1.37,
      toward: -21.12,
      rotationY: 3.1416,
      scale: 1,
    });
    expect(layout?.lakeId).toBe(1);
  });

  it('checks the identity of the location', () => {
    expect(errorsOf(lakeLayout({ location: 'forest-lake' }))).toContain(
      'location must be "village-pond", the folder name.',
    );
    expect(errorsOf(lakeLayout({ frame: 'bridge-span' }))).toContain(
      'frame must be "lake-site" for village-pond.',
    );
    expect(errorsOf(lakeLayout({ lakeId: 2 }))).toContain(
      'lakeId must be 1, the lake id of village-pond.',
    );
    expect(errorsOf(lakeLayout({ units: 'cm' }))).toContain('units must be "m".');
    expect(errorsOf(lakeLayout({ ground: 'pond' }))).toContain(
      'ground must be "village-pond", the name of the location GLB.',
    );
  });

  it('keeps the water at -0.5 m and the whole core square inside the outline', () => {
    expect(errorsOf(lakeLayout({ water: { level: -0.4, outline: OUTLINE } }))[0]).toMatch(
      /water.level/,
    );
    const notch: Point2[] = [
      [-30, -30],
      [30, -30],
      [30, 30],
      [5, 30],
      [0, 10],
      [-5, 30],
      [-30, 30],
    ];
    expect(errorsOf(lakeLayout({ water: { level: -0.5, outline: notch } }))[0]).toMatch(
      /core square/,
    );
    const outlineOf = (outline: unknown) =>
      errorsOf(lakeLayout({ water: { level: -0.5, outline } }));
    expect(
      outlineOf([
        [0, 0],
        [1, 1],
      ])[0],
    ).toMatch(/three/);
    expect(
      outlineOf([
        [0, 0],
        [1, 'x'],
        [2, 2],
      ])[0],
    ).toMatch(/outline\[1\]/);
  });

  it('takes the fishing spot of the design prompt anywhere in the area outside the core', () => {
    const spotOf = (fishingSpot: unknown) =>
      validateLocationLayout(lakeLayout({ fishingSpot }), 'village-pond', context).layout
        ?.fishingSpot;
    // The Village Pond jetty deck, the City River dock edge, and the Quarry Lake crane pad.
    expect(spotOf({ across: 0, toward: -18.5 })).toEqual({ across: 0, toward: -18.5, up: 0 });
    expect(spotOf({ across: -14.271, toward: -19.6, up: 4.4647 })).toEqual({
      across: -14.271,
      toward: -19.6,
      up: 4.4647,
    });
    expect(spotOf({ across: 6.5, toward: -24.5 })).toEqual({ across: 6.5, toward: -24.5, up: 0 });
    // A side shore or the edge of the core square is fine; a cell of the grid is not.
    expect(spotOf({ across: -21, toward: 0 })).toEqual({ across: -21, toward: 0, up: 0 });
    expect(spotOf({ across: 0, toward: -18 })).toEqual({ across: 0, toward: -18, up: 0 });
    expect(errorsOf(lakeLayout({ fishingSpot: { across: 0, toward: -10 } }))[0]).toMatch(
      /outside the core square/,
    );
    expect(errorsOf(lakeLayout({ fishingSpot: { across: 70, toward: -40 } }))[0]).toMatch(
      /area radius/,
    );
    expect(
      errorsOf(lakeLayout({ fishingSpot: { across: 0, toward: -20, up: 'deck' } }))[0],
    ).toMatch(/fishingSpot/);
    expect(errorsOf(lakeLayout({ fishingSpot: undefined }))[0]).toMatch(/fishingSpot/);
  });

  it('passes the river cross section of City River through and checks it', () => {
    const crossSection = [
      [-24.98, 0],
      [-18.98, 0],
      [-18.98, -1.6],
      [-16.58, -4],
      [22, -0.49],
      [42, 0],
    ];
    const river = (value: unknown) =>
      validateLocationLayout(lakeLayout({ river: value }), 'village-pond', context);
    const accepted = river({
      note: 'descriptive',
      axis: 'across',
      crossSection,
      crossSectionKeys: ['toward', 'up'],
      openEnds: [],
    });
    expect(accepted.issues).toEqual([]);
    expect(accepted.layout?.river).toEqual({ axis: 'across', crossSection });
    expect(validateLocationLayout(lakeLayout(), 'village-pond', context).layout?.river).toBeNull();
    const errors = (value: unknown) =>
      river(value)
        .issues.filter((issue) => issue.severity === 'error')
        .map((issue) => issue.path);
    expect(errors({ axis: 'toward', crossSection })).toEqual(['river.axis']);
    expect(errors({ axis: 'across', crossSection: [[0, 0]] })).toEqual(['river.crossSection']);
    expect(
      errors({
        axis: 'across',
        crossSection: [
          [0, 0],
          [-1, -2],
          [3, 0],
        ],
      }),
    ).toEqual(['river.crossSection[1]']);
    expect(
      errors({
        axis: 'across',
        crossSection: [
          [0, 0],
          [3, -1],
        ],
      }),
    ).toEqual(['river.crossSection']);
    expect(errors({ axis: 'across', crossSection, crossSectionKeys: ['up', 'toward'] })).toEqual([
      'river.crossSectionKeys',
    ]);
  });

  it('keeps placements out of the core square, inside the area, and off the road corridor', () => {
    expect(errorsOf(placementAt(0, 0))[0]).toMatch(/core square/);
    expect(errorsOf(placementAt(70, 30))[0]).toMatch(/area radius/);
    expect(errorsOf(placementAt(4, -50))[0]).toMatch(/road corridor/);
    expect(errorsOf(placementAt(6, -50))).toEqual([]);
    // Forest Lake has the narrow road: 3.6 / 2 + 1.5 = 3.3 m to each side.
    const forest = (across: number) =>
      errorsOf(
        {
          ...placementAt(across, -50),
          location: 'forest-lake',
          lakeId: 2,
          ground: 'forest-lake',
        },
        'forest-lake',
      );
    expect(forest(3)).toHaveLength(1);
    expect(forest(4)).toEqual([]);
  });

  it('lets living things and stones vary their scale within the ranges of the prompts', () => {
    // A duck is an animal at real scale; the jetty a built prop.
    expect(errorsOf(placementAt(25, 25, { scale: 1.05 }))[0]).toMatch(/must be 1/);
    const scaled = (asset: string, slug: string, scale: number) =>
      errorsOf(
        lakeLayout({
          placements: [{ asset, slug, across: 25, up: 0, toward: 25, rotationY: 0, scale }],
        }),
      );
    expect(scaled('A-008', 'broadleaf-tree', 0.9)).toEqual([]);
    expect(scaled('A-008', 'broadleaf-tree', 1.4)).toEqual([]);
    expect(scaled('A-008', 'broadleaf-tree', 1.5)[0]).toMatch(/0.9 to 1.4/);
    expect(scaled('A-008', 'broadleaf-tree', 0.85)[0]).toMatch(/0.9 to 1.4/);
    expect(scaled('A-011', 'reed-and-cattail-clump', 1.29)).toEqual([]);
    expect(scaled('A-011', 'reed-and-cattail-clump', 1.35)[0]).toMatch(/0.7 to 1.3/);
    expect(scaled('A-001', 'village-pond-jetty', 1.1)[0]).toMatch(/must be 1/);
  });

  it('checks each placement asset against the generation manifest when it has one', () => {
    expect(errorsOf(placementAt(25, 25, { asset: 'C-999' }))[0]).toMatch(
      /not in the generation manifest/,
    );
    expect(errorsOf(placementAt(25, 25, { slug: 'chicken' }))[0]).toMatch(/must be "duck"/);
    expect(errorsOf(placementAt(25, 25, { rotationY: 'north' }))[0]).toMatch(
      /rotationY must be a finite number/,
    );
    // Without a manifest the folder is taken as written.
    expect(
      validateLocationLayout(placementAt(25, 25, { slug: 'chicken' }), 'village-pond').issues,
    ).toEqual([]);
  });

  it('warns about unknown keys and an em dash in a note without blocking the layout', () => {
    const dash = String.fromCodePoint(0x2014);
    const { layout, issues } = validateLocationLayout(
      lakeLayout({
        version: 2,
        placements: [
          {
            asset: 'C-192',
            slug: 'duck',
            across: 25,
            up: 0,
            toward: 25,
            rotationY: 0,
            scale: 1,
            note: `duck ${dash} near`,
            tint: 'x',
          },
        ],
      }),
      'village-pond',
      context,
    );
    expect(layout).toBeDefined();
    expect(issues.map((issue) => `${issue.severity} ${issue.path}`)).toEqual([
      'warning version',
      'warning placements[0].tint',
      'warning placements[0].note',
    ]);
  });

  it('accepts the bridge span frame without a lake, a fishing spot, or the core square rule', () => {
    const { layout, issues } = validateLocationLayout(BRIDGE_LAYOUT, 'bridge-creek', context);
    expect(issues).toEqual([]);
    expect(layout?.fishingSpot).toBeNull();
    expect(layout?.span).toBeNull();
    expect(errorsOf({ ...BRIDGE_LAYOUT, lakeId: 1 }, 'bridge-creek')[0]).toMatch(/lakeId/);
    expect(
      errorsOf({ ...BRIDGE_LAYOUT, fishingSpot: { across: 0, toward: 0 } }, 'bridge-creek'),
    ).toEqual(['fishingSpot must be absent or null outside a lake.']);
    const spanned = validateLocationLayout(
      { ...BRIDGE_LAYOUT, span: { roadMeters: [372, 412], middleMeters: 392 } },
      'bridge-creek',
      context,
    );
    expect(spanned.layout?.span).toEqual({ roadMeters: [372, 412], middleMeters: 392 });
    expect(
      errorsOf(
        { ...BRIDGE_LAYOUT, span: { roadMeters: [412, 372], middleMeters: 392 } },
        'bridge-creek',
      )[0],
    ).toMatch(/span/);
    expect(errorsOf(lakeLayout({ span: { roadMeters: [0, 2], middleMeters: 1 } }))[0]).toMatch(
      /span is only allowed/,
    );
  });
});

describe('parseShippedLocation', () => {
  const shippedLake = (overrides: Record<string, unknown> = {}) => {
    const layout = lakeLayout();
    const placements = (layout.placements as Record<string, unknown>[]).map((placement) => ({
      ...placement,
      slot: placement.asset === 'A-001' ? 'jetty-village-pond' : null,
      model:
        placement.asset === 'A-001'
          ? '/assets/models/landmarks/jetty-village-pond.glb'
          : '/assets/models/locations/parts/broadleaf-tree.glb',
    }));
    return {
      ...layout,
      groundModel: '/assets/models/locations/village-pond.glb',
      placements,
      ...overrides,
    };
  };
  const SPAN = {
    roadMeters: [372, 412],
    middleMeters: 392,
    profile: [
      [-20, 0],
      [-6.9, 1.39],
      [6.9, 1.39],
      [20, 0],
    ],
    clearance: { deckTop: 1.39, width: 4.84, height: 4.33, from: -4.9, to: 4.9 },
  };
  const CREEK = {
    left: [
      [-3, 0],
      [0, -0.9],
      [3, 0],
    ],
    right: [
      [-3, 0.01],
      [0, -1.2],
      [3, -0.02],
    ],
  };
  const shippedCreek = (overrides: Record<string, unknown> = {}) => ({
    ...BRIDGE_LAYOUT,
    groundModel: '/assets/models/locations/bridge-creek.glb',
    span: SPAN,
    creek: CREEK,
    placements: BRIDGE_LAYOUT.placements.map((placement) => ({
      ...placement,
      slot: 'bridge-pond',
      model: '/assets/models/terrain/bridge-pond.glb',
    })),
    ...overrides,
  });
  const shippedErrors = (raw: unknown, slug: LocationSlug) =>
    parseShippedLocation(raw, slug)
      .issues.filter((issue) => issue.severity === 'error')
      .map((issue) => issue.path);

  it('reads the ground model and the model of every placement', () => {
    const { location, issues } = parseShippedLocation(shippedLake(), 'village-pond');
    expect(issues).toEqual([]);
    expect(location?.groundModel).toBe('/assets/models/locations/village-pond.glb');
    expect(location?.placements.map((placement) => [placement.slot, placement.model])).toEqual([
      ['jetty-village-pond', '/assets/models/landmarks/jetty-village-pond.glb'],
      [null, '/assets/models/locations/parts/broadleaf-tree.glb'],
    ]);
    expect(location?.span).toBeNull();
    expect(location?.creek).toBeNull();
    expect(shippedErrors(shippedLake({ groundModel: 'pond.glb' }), 'village-pond')).toEqual([
      'groundModel',
    ]);
    const broken = shippedLake();
    (broken.placements[0] as Record<string, unknown>).model = 'C:\\models\\jetty.glb';
    expect(shippedErrors(broken, 'village-pond')).toEqual(['placements[0].model']);
  });

  it('reads the measured road profile and creek ends of Bridge Creek', () => {
    const { location, issues } = parseShippedLocation(shippedCreek(), BRIDGE_CREEK);
    expect(issues).toEqual([]);
    expect(location?.span?.profile).toEqual(SPAN.profile);
    expect(location?.creek).toEqual(CREEK);
    expect(shippedErrors(shippedCreek({ span: { ...SPAN, profile: [] } }), BRIDGE_CREEK)).toEqual([
      'span.profile',
    ]);
    expect(location?.span?.clearance).toEqual(SPAN.clearance);
    for (const clearance of [
      undefined,
      { ...SPAN.clearance, height: Number.NaN },
      { ...SPAN.clearance, width: 0 },
      { ...SPAN.clearance, from: 5, to: -5 },
    ]) {
      expect(shippedErrors(shippedCreek({ span: { ...SPAN, clearance } }), BRIDGE_CREEK)).toEqual([
        'span.clearance',
      ]);
    }
    expect(shippedErrors(shippedCreek({ creek: null }), BRIDGE_CREEK)).toEqual(['creek']);
    expect(
      shippedErrors(
        shippedCreek({
          creek: {
            ...CREEK,
            left: [
              [-3, -0.4],
              [3, 0],
            ],
          },
        }),
        BRIDGE_CREEK,
      ),
    ).toEqual(['creek.left']);
    expect(shippedErrors(shippedLake({ creek: CREEK }), 'village-pond')).toEqual(['creek']);
  });
});

describe('polygon helpers', () => {
  it('finds points inside, outside, and on the boundary', () => {
    expect(pointInPolygon([0, 0], OUTLINE)).toBe(true);
    expect(pointInPolygon([30, 0], OUTLINE)).toBe(true);
    expect(pointInPolygon([31, 0], OUTLINE)).toBe(false);
  });

  it('tells crossing segments from touching ones', () => {
    expect(segmentsCross([-1, 0], [1, 0], [0, -1], [0, 1])).toBe(true);
    expect(segmentsCross([-1, 0], [0, 0], [0, 0], [0, 1])).toBe(false);
  });

  it('contains the square only when no edge cuts into it', () => {
    expect(polygonContainsSquare(OUTLINE, 18)).toBe(true);
    expect(polygonContainsSquare(OUTLINE, 31)).toBe(false);
    const cut: Point2[] = [
      [-30, -30],
      [30, -30],
      [30, 30],
      [19, 30],
      [19, 0],
      [17, 0],
      [17, 30],
      [-30, 30],
    ];
    expect(polygonContainsSquare(cut, 18)).toBe(false);
  });
});
