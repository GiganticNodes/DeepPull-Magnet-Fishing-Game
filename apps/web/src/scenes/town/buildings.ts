import { placeParts, type Part } from './kit.ts';
import { FUEL_PUMP_SPOTS, MERCHANT_COUNTER, type TownBuilding } from './town-layout.ts';

/**
 * The placeholder models of Town (PRD 15.3 group 3) as parts of the low poly kit, each in the
 * frame of its building: centered on the footprint, the front toward +Z. They stand in for the
 * models of the asset batches until those land in the manifest; then only the look changes, and
 * the colliders of the solid parts stay.
 */

/** The shared palette of the placeholders (PRD 15.1), close to the interface colors. */
export const TOWN_COLORS = {
  rust: '#a4553a',
  brick: '#9a4a35',
  steelBlue: '#5f7d8c',
  cream: '#e9e1c8',
  stone: '#cfc6ad',
  trim: '#f2efe6',
  slate: '#3d4b52',
  roofSlate: '#55626a',
  wood: '#8a6a45',
  darkWood: '#5e4630',
  lightWood: '#b08d5e',
  doorway: '#2f2822',
  glass: '#9fc3cf',
  metal: '#9aa3a6',
  darkMetal: '#4c5357',
  rubber: '#2b2b2b',
  brass: '#d2a23a',
  canvasRed: '#c8553d',
  canvasLight: '#efe8d6',
  paper: '#efe8d6',
  paperYellow: '#e9d9a0',
  paperBlue: '#cfe0e6',
  concrete: '#b9b4a6',
  pumpRed: '#c8553d',
  leaf: '#5f8a4a',
  paving: '#cdb98a',
  path: '#bba77a',
} as const;

const C = TOWN_COLORS;

/** Two glass panes with a frame, on the front wall at `z`. */
function window(x: number, y: number, z: number, width = 1.3, height = 1.1): Part[] {
  return [
    {
      shape: 'box',
      size: [width + 0.16, height + 0.16, 0.06],
      at: [x, y - 0.08, z],
      color: C.trim,
    },
    { shape: 'box', size: [width, height, 0.1], at: [x, y, z], color: C.glass },
  ];
}

/** The scrap and antiques shop: rusty walls, an awning, and a pile of scrap. */
function shop(): Part[] {
  const front = 3.5;
  const stripes: Part[] = [0, 1, 2, 3, 4].map((index) => ({
    shape: 'box',
    size: [1.3, 0.12, 2],
    at: [-2.6 + index * 1.3, 3.2, front + 1],
    tilt: 0.28,
    color: index % 2 === 0 ? C.brass : C.canvasLight,
  }));
  return [
    { shape: 'box', size: [10, 4.2, 7], at: [0, 0, -0.5], color: C.rust, solid: true },
    {
      shape: 'gable',
      size: [7.8, 1.7, 10.8],
      at: [0, 4.2, -0.5],
      turn: Math.PI / 2,
      color: C.slate,
    },
    { shape: 'box', size: [3.2, 2.9, 0.1], at: [0, 0, front], color: C.doorway },
    ...window(-3.3, 1.4, front),
    ...window(3.3, 1.4, front),
    ...stripes,
    { shape: 'box', size: [4.4, 0.9, 0.14], at: [0, 3.35, front + 0.02], color: C.darkWood },
    { shape: 'box', size: [3.8, 0.5, 0.18], at: [0, 3.55, front + 0.02], color: C.brass },
    // The counter with the scale stands in front of the merchant (`merchantCounterParts`).
    // Scrap on the east side.
    { shape: 'cylinder', size: [0.62, 0.9, 0.62], at: [5.9, 0, 1.6], color: C.brick, solid: true },
    { shape: 'cylinder', size: [0.62, 0.9, 0.62], at: [6.0, 0, 0.7], color: C.steelBlue },
    {
      shape: 'box',
      size: [0.9, 0.7, 0.9],
      at: [6.1, 0, -0.5],
      turn: 0.3,
      color: C.wood,
      solid: true,
    },
    { shape: 'box', size: [0.7, 0.55, 0.7], at: [6.0, 0.7, -0.5], turn: 0.7, color: C.lightWood },
    {
      shape: 'cylinder',
      size: [0.9, 0.24, 0.9],
      at: [6.2, 0.12, -1.8],
      roll: Math.PI / 2,
      sides: 10,
      color: C.rubber,
    },
  ];
}

/** The workshop and garage: a wide steel shed, the garage door, a workbench, and tires. */
function workshop(): Part[] {
  const front = 5;
  const grooves: Part[] = [0.8, 1.6, 2.4, 3.2].map((y) => ({
    shape: 'box',
    size: [5.4, 0.08, 0.06],
    at: [2.8, y, front + 0.1],
    color: C.darkMetal,
  }));
  return [
    { shape: 'box', size: [14, 5.2, 10], at: [0, 0, 0], color: C.steelBlue, solid: true },
    { shape: 'box', size: [14.6, 0.35, 10.6], at: [0, 5.2, 0], color: C.slate },
    { shape: 'box', size: [5.6, 4, 0.1], at: [2.8, 0, front], color: C.metal },
    ...grooves,
    ...window(-3.4, 1.5, front, 2.6, 1.4),
    { shape: 'box', size: [6.4, 1, 0.14], at: [0, 4.15, front + 0.02], color: C.brass },
    { shape: 'box', size: [5.8, 0.5, 0.18], at: [0, 4.4, front + 0.02], color: C.slate },
    // The workbench with a vise.
    { shape: 'box', size: [2, 0.9, 0.8], at: [-5.6, 0, front + 0.7], color: C.wood, solid: true },
    { shape: 'box', size: [0.3, 0.2, 0.25], at: [-5.0, 0.9, front + 0.7], color: C.darkMetal },
    // Tires and an oil drum on the east side.
    ...[0, 1, 2].map((level): Part => ({
      shape: 'cylinder',
      size: [0.8, 0.26, 0.8],
      at: [7.8, level * 0.26, 3.4],
      sides: 10,
      color: C.rubber,
      solid: level === 0,
    })),
    {
      shape: 'cylinder',
      size: [0.62, 0.9, 0.62],
      at: [7.8, 0, 2.0],
      color: C.canvasRed,
      solid: true,
    },
  ];
}

/** The fuel station: a canopy on four posts, the kiosk behind it, and the price board. */
function fuelStation(): Part[] {
  const posts: Part[] = [
    [-4.4, 0.6],
    [4.4, 0.6],
    [-4.4, 5.4],
    [4.4, 5.4],
  ].map(([x = 0, z = 0]) => ({
    shape: 'cylinder',
    size: [0.3, 4.4, 0.3],
    at: [x, 0, z],
    color: C.trim,
    solid: true,
  }));
  return [
    { shape: 'box', size: [10, 0.4, 6.5], at: [0, 4.4, 3], color: C.trim },
    { shape: 'box', size: [10.1, 0.2, 6.6], at: [0, 4.5, 3], color: C.canvasRed },
    ...posts,
    { shape: 'box', size: [6, 3.2, 4.5], at: [0, 0, -3.5], color: C.cream, solid: true },
    { shape: 'box', size: [6.4, 0.3, 4.9], at: [0, 3.2, -3.5], color: C.slate },
    { shape: 'box', size: [1, 2.2, 0.1], at: [1.6, 0, -1.25], color: C.doorway },
    ...window(-1.2, 1.1, -1.25, 2, 1),
    // The price board on its post at the front corner.
    {
      shape: 'cylinder',
      size: [0.16, 3, 0.16],
      at: [5.6, 0, 5.6],
      color: C.darkMetal,
      solid: true,
    },
    { shape: 'box', size: [1.4, 1.5, 0.16], at: [5.6, 2.6, 5.6], color: C.slate },
    { shape: 'box', size: [1.1, 0.3, 0.2], at: [5.6, 3.6, 5.6], color: C.brass },
  ];
}

/**
 * The merchant's counter, in his frame (his soles at the origin, +Z the way he faces): a wooden
 * counter with its top at `MERCHANT_COUNTER_TOP` right in front of him, where his `weigh` clip
 * rests his hand and where the counter scale stands (`systems/town/counter-scale.ts`), reaching
 * from beside his left hand past the scale on his right. Drawn and solid in front of the shop
 * whichever shop model stands there: the shop's model has no counter of its own.
 */
export function merchantCounterParts(): Part[] {
  const { x, back, front, width, top } = MERCHANT_COUNTER;
  const depth = front - back;
  const middle = (front + back) / 2;
  return [
    { shape: 'box', size: [width - 0.1, 0.08, depth - 0.1], at: [x, 0, middle], color: C.darkWood },
    {
      shape: 'box',
      size: [width - 0.06, top - 0.12, depth - 0.06],
      at: [x, 0.08, middle],
      color: C.wood,
      solid: true,
    },
    // Two front boards with a seam between them, and a rail under the top.
    {
      shape: 'box',
      size: [width / 2 - 0.05, top - 0.24, 0.02],
      at: [x - width / 4, 0.12, front - 0.03],
      color: C.darkWood,
    },
    {
      shape: 'box',
      size: [width / 2 - 0.05, top - 0.24, 0.02],
      at: [x + width / 4, 0.12, front - 0.03],
      color: C.darkWood,
    },
    {
      shape: 'box',
      size: [width - 0.04, 0.05, 0.03],
      at: [x, top - 0.1, front - 0.03],
      color: C.trim,
    },
    { shape: 'box', size: [width, 0.04, depth], at: [x, top - 0.04, middle], color: C.darkWood },
  ];
}

/** One fuel pump on its island, in its own frame. */
export function fuelPumpParts(): Part[] {
  return [
    { shape: 'box', size: [1.2, 0.2, 2.2], at: [0, 0, 0], color: C.concrete, solid: true },
    { shape: 'box', size: [0.75, 1.6, 0.5], at: [0, 0.2, 0], color: C.pumpRed, solid: true },
    { shape: 'box', size: [0.8, 0.3, 0.55], at: [0, 1.8, 0], color: C.trim },
    { shape: 'box', size: [0.5, 0.3, 0.06], at: [0, 1.2, 0.26], color: C.slate },
    { shape: 'box', size: [0.14, 0.3, 0.16], at: [0.45, 0.9, 0], color: C.rubber },
    { shape: 'cylinder', size: [0.05, 0.7, 0.05], at: [0.45, 0.25, 0.12], color: C.rubber },
  ];
}

/** The museum: a stone hall with a portico of columns, steps, and a pediment. */
function museum(): Part[] {
  const columns: Part[] = [-3.3, -1.1, 1.1, 3.3].map((x) => ({
    shape: 'cylinder',
    size: [0.6, 5, 0.6],
    at: [x, 0.35, 5],
    color: C.trim,
    solid: true,
  }));
  return [
    { shape: 'box', size: [16.6, 0.4, 10.6], at: [0, 0, -1.5], color: C.stone },
    { shape: 'box', size: [16, 6, 10], at: [0, 0.4, -1.5], color: C.cream, solid: true },
    {
      shape: 'gable',
      size: [10.8, 1.8, 16.8],
      at: [0, 6.4, -1.5],
      turn: Math.PI / 2,
      color: C.roofSlate,
    },
    // The portico.
    { shape: 'box', size: [9, 0.35, 2.2], at: [0, 0, 4.6], color: C.stone },
    { shape: 'box', size: [9.4, 0.18, 0.7], at: [0, 0, 6.05], color: C.stone },
    ...columns,
    { shape: 'box', size: [9.4, 0.5, 2.4], at: [0, 5.35, 4.6], color: C.cream },
    {
      shape: 'gable',
      size: [2.4, 1.3, 9.4],
      at: [0, 5.85, 4.6],
      turn: Math.PI / 2,
      color: C.cream,
    },
    { shape: 'box', size: [1.8, 3, 0.1], at: [0, 0.4, 3.5], color: C.darkWood },
    { shape: 'box', size: [3.2, 0.5, 0.12], at: [0, 4.3, 3.52], color: C.brass },
    ...window(-5.6, 1.8, 3.5, 1.2, 2.2),
    ...window(5.6, 1.8, 3.5, 1.2, 2.2),
  ];
}

/** The street vendor's stall: four posts, a striped canopy, the counter with hats and boots. */
function stall(): Part[] {
  const posts: Part[] = [
    [-1.55, -1.1],
    [1.55, -1.1],
    [-1.55, 1.1],
    [1.55, 1.1],
  ].map(([x = 0, z = 0]) => ({
    shape: 'box',
    size: [0.12, 2.6, 0.12],
    at: [x, 0, z],
    color: C.wood,
  }));
  const canopy: Part[] = [0, 1, 2, 3].map((index) => ({
    shape: 'box',
    size: [0.85, 0.08, 2.7],
    at: [-1.275 + index * 0.85, 2.55, 0],
    tilt: -0.16,
    color: index % 2 === 0 ? C.canvasRed : C.canvasLight,
  }));
  return [
    ...posts,
    ...canopy,
    { shape: 'box', size: [3.1, 0.95, 0.6], at: [0, 0, 0.8], color: C.lightWood, solid: true },
    // Hats, vests, and boots on the counter.
    { shape: 'cylinder', size: [0.4, 0.03, 0.4], at: [-1, 0.95, 0.8], color: C.paperYellow },
    { shape: 'cylinder', size: [0.2, 0.14, 0.2], at: [-1, 0.98, 0.8], color: C.paperYellow },
    { shape: 'box', size: [0.45, 0.08, 0.35], at: [-0.2, 0.95, 0.8], color: C.leaf },
    { shape: 'box', size: [0.45, 0.08, 0.35], at: [-0.2, 1.03, 0.8], color: C.brass },
    { shape: 'box', size: [0.16, 0.3, 0.26], at: [0.6, 0.95, 0.8], color: C.darkWood },
    { shape: 'box', size: [0.16, 0.3, 0.26], at: [0.85, 0.95, 0.8], color: C.darkWood },
    // Crates behind the vendor.
    { shape: 'box', size: [0.8, 0.7, 0.6], at: [-1.0, 0, -0.95], color: C.wood, solid: true },
    { shape: 'box', size: [0.7, 0.5, 0.6], at: [0.9, 0, -0.95], color: C.lightWood, solid: true },
  ];
}

/** The notice board on two posts, with its little roof and the day's notes. */
function board(): Part[] {
  const notes = (
    [
      [-0.75, 1.45, C.paper],
      [-0.2, 1.55, C.paperYellow],
      [0.4, 1.4, C.paperBlue],
      [0.8, 1.6, C.paper],
      [-0.5, 1.05, C.paperBlue],
      [0.2, 1.0, C.paper],
    ] as const
  ).map(([x, y, color]): Part => ({
    shape: 'box',
    size: [0.32, 0.36, 0.02],
    at: [x, y, 0.1],
    color,
  }));
  return [
    { shape: 'box', size: [0.14, 2.4, 0.14], at: [-1.15, 0, 0], color: C.darkWood },
    { shape: 'box', size: [0.14, 2.4, 0.14], at: [1.15, 0, 0], color: C.darkWood },
    { shape: 'box', size: [2.5, 1.4, 0.12], at: [0, 0.85, 0], color: C.darkWood },
    { shape: 'box', size: [2.3, 1.2, 0.04], at: [0, 0.95, 0.07], color: C.lightWood },
    ...notes,
    {
      shape: 'gable',
      size: [0.9, 0.35, 2.9],
      at: [0, 2.35, 0],
      turn: Math.PI / 2,
      color: C.darkWood,
    },
    {
      shape: 'box',
      size: [2.6, 2.4, 0.4],
      at: [0, 0, 0],
      color: C.darkWood,
      solid: true,
      hidden: true,
    },
  ];
}

/** A house with its roof ridge along the front, a door, two windows, and a chimney. */
function houseGable(walls: string, roof: string): Part[] {
  return [
    { shape: 'box', size: [8, 3.4, 7], at: [0, 0, 0], color: walls, solid: true },
    { shape: 'gable', size: [7.8, 2.2, 8.8], at: [0, 3.4, 0], turn: Math.PI / 2, color: roof },
    { shape: 'box', size: [0.7, 1.6, 0.7], at: [2.4, 3.6, -1.4], color: C.brick },
    { shape: 'box', size: [1.1, 2.1, 0.1], at: [-1.6, 0, 3.5], color: C.darkWood },
    { shape: 'box', size: [1.6, 0.18, 1], at: [-1.6, 0, 3.9], color: C.stone },
    ...window(1.6, 1.2, 3.5, 1.4, 1),
    ...window(-3.2, 1.2, 3.5, 0.9, 1),
  ];
}

/** A house with its gable to the front, a centered door, and a window on each side. */
function houseFront(walls: string, roof: string): Part[] {
  return [
    { shape: 'box', size: [7, 3.2, 8], at: [0, 0, 0], color: walls, solid: true },
    { shape: 'gable', size: [7.8, 2.6, 8.8], at: [0, 3.2, 0], color: roof },
    { shape: 'box', size: [0.7, 1.8, 0.7], at: [-2, 3.4, -2.2], color: C.brick },
    { shape: 'box', size: [1.1, 2.1, 0.1], at: [0, 0, 4], color: C.darkWood },
    { shape: 'box', size: [1.6, 0.18, 1], at: [0, 0, 4.4], color: C.stone },
    ...window(-2.2, 1.2, 4, 1.1, 1),
    ...window(2.2, 1.2, 4, 1.1, 1),
    ...window(0, 3.6, 4, 0.8, 0.7),
  ];
}

/** The parts of a building's placeholder, in its frame. */
export function buildingParts(building: TownBuilding): Part[] {
  switch (building.kind) {
    case 'shop':
      return shop();
    case 'workshop':
      return workshop();
    case 'fuelStation':
      return fuelStation();
    case 'museum':
      return museum();
    case 'stall':
      return stall();
    case 'board':
      return board();
    case 'houseGable':
      return houseGable(building.walls ?? C.cream, building.roof ?? C.roofSlate);
    case 'houseFront':
      return houseFront(building.walls ?? C.cream, building.roof ?? C.roofSlate);
  }
}

/** The pumps of the fuel station, in the station's frame: for its colliders. */
export function fuelPumpsInStation(): Part[] {
  return FUEL_PUMP_SPOTS.flatMap(([x, z]) => placeParts(fuelPumpParts(), [x, 0, z]));
}

/** A street lamp's post and arm, in its frame: the arm reaches toward +Z. */
export function lampPostParts(): Part[] {
  return [
    { shape: 'cylinder', size: [0.36, 0.3, 0.36], at: [0, 0, 0], color: C.darkMetal },
    {
      shape: 'cylinder',
      size: [0.14, 4.4, 0.14],
      at: [0, 0.3, 0],
      taper: 0.7,
      sides: 6,
      color: C.darkMetal,
    },
    { shape: 'box', size: [0.08, 0.08, 1.1], at: [0, 4.55, 0.5], color: C.darkMetal },
    { shape: 'box', size: [0.05, 0.25, 0.05], at: [0, 4.35, 1.0], color: C.darkMetal },
    { shape: 'pyramid', size: [0.42, 0.2, 0.42], at: [0, 4.3, 1.0], color: C.darkMetal },
  ];
}

/**
 * A street lamp's glass under the cap at the end of the arm: the part that glows at night. It
 * has a material of its own, so its vertex color is not used.
 */
export function lampHeadParts(): Part[] {
  return [
    {
      shape: 'cylinder',
      size: [0.34, 0.42, 0.34],
      at: [0, 3.88, 1.0],
      taper: 0.8,
      sides: 6,
      color: C.paper,
    },
  ];
}

/** A bench of slats on two legs, its seat facing +Z. */
export function benchParts(): Part[] {
  return [
    { shape: 'box', size: [0.12, 0.45, 0.5], at: [-0.75, 0, 0], color: C.darkMetal },
    { shape: 'box', size: [0.12, 0.45, 0.5], at: [0.75, 0, 0], color: C.darkMetal },
    { shape: 'box', size: [1.8, 0.07, 0.5], at: [0, 0.45, 0], color: C.wood },
    { shape: 'box', size: [1.8, 0.4, 0.06], at: [0, 0.55, -0.24], tilt: -0.15, color: C.wood },
    {
      shape: 'box',
      size: [1.8, 0.9, 0.5],
      at: [0, 0, 0],
      color: C.wood,
      solid: true,
      hidden: true,
    },
  ];
}
