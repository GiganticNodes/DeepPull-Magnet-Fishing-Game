import type { Part, Triple } from '../../scenes/town/kit.ts';

/**
 * The low poly person every placeholder figure is made of (PRD 15.3 groups 8 and 10): legs,
 * body, head, and arms in the colors of a look, 1.8 meters tall, facing +Z, standing on its
 * base. The limbs come apart at the hips and shoulders, so a rig can swing them: each limb's
 * parts are given in the frame of its joint.
 */

export type Hat = 'none' | 'cap' | 'bucket' | 'straw' | 'flat';

/** How tall the figure stands at scale 1, in meters. */
export const FIGURE_HEIGHT_METERS = 1.8;

export interface Look {
  readonly skin: string;
  readonly hair: string;
  readonly shirt: string;
  readonly trousers: string;
  readonly shoes: string;
  readonly hat: Hat;
  readonly hatColor?: string;
  /** An apron over the shirt, in this color. */
  readonly apron?: string;
  /** A vest over the shirt, in this color. */
  readonly vest?: string;
  /** Glasses, for the curator. */
  readonly glasses?: boolean;
  /** Overall size: 1 for an adult, less for the kid. */
  readonly scale?: number;
}

/** Where the joints are, in the figure's frame at scale 1. */
export const JOINTS = {
  hipLeft: [0.1, 0.86, 0],
  hipRight: [-0.1, 0.86, 0],
  shoulderLeft: [0.27, 1.46, 0],
  shoulderRight: [-0.27, 1.46, 0],
} as const satisfies Record<string, Triple>;

export interface FigureParts {
  /** Body, head, and hat, in the figure's frame. */
  readonly body: readonly Part[];
  /** Each limb in the frame of its joint (`JOINTS`), hanging down. */
  readonly legLeft: readonly Part[];
  readonly legRight: readonly Part[];
  readonly armLeft: readonly Part[];
  readonly armRight: readonly Part[];
}

function leg(look: Look): Part[] {
  return [
    { shape: 'box', size: [0.17, 0.78, 0.2], at: [0, -0.78, 0], color: look.trousers },
    { shape: 'box', size: [0.19, 0.08, 0.28], at: [0, -0.86, 0.04], color: look.shoes },
  ];
}

function arm(look: Look): Part[] {
  return [
    { shape: 'box', size: [0.11, 0.56, 0.13], at: [0, -0.56, 0], color: look.shirt },
    { shape: 'box', size: [0.1, 0.1, 0.1], at: [0, -0.66, 0], color: look.skin },
  ];
}

function hat(look: Look): Part[] {
  const color = look.hatColor ?? look.hair;
  switch (look.hat) {
    case 'none':
      return [];
    case 'cap':
      return [
        { shape: 'cylinder', size: [0.27, 0.09, 0.27], at: [0, 1.74, 0], sides: 8, color },
        { shape: 'box', size: [0.2, 0.025, 0.14], at: [0, 1.75, 0.16], color },
      ];
    case 'flat':
      return [
        {
          shape: 'cylinder',
          size: [0.29, 0.07, 0.31],
          at: [0, 1.75, 0.02],
          taper: 0.85,
          sides: 8,
          color,
        },
        { shape: 'box', size: [0.22, 0.02, 0.1], at: [0, 1.75, 0.17], color },
      ];
    case 'bucket':
      return [
        { shape: 'cylinder', size: [0.4, 0.025, 0.4], at: [0, 1.72, 0], sides: 8, color },
        {
          shape: 'cylinder',
          size: [0.28, 0.13, 0.28],
          at: [0, 1.73, 0],
          taper: 0.85,
          sides: 8,
          color,
        },
      ];
    case 'straw':
      return [
        { shape: 'cylinder', size: [0.6, 0.025, 0.6], at: [0, 1.74, 0], sides: 10, color },
        {
          shape: 'cylinder',
          size: [0.27, 0.12, 0.27],
          at: [0, 1.75, 0],
          taper: 0.9,
          sides: 8,
          color,
        },
      ];
  }
}

/** The parts of a person in a look, at scale 1. Scale the whole figure for `look.scale`. */
export function figureParts(look: Look): FigureParts {
  const body: Part[] = [
    { shape: 'box', size: [0.38, 0.16, 0.22], at: [0, 0.8, 0], color: look.trousers },
    {
      shape: 'cylinder',
      size: [0.44, 0.58, 0.27],
      at: [0, 0.94, 0],
      taper: 1.12,
      sides: 6,
      color: look.shirt,
    },
    { shape: 'cylinder', size: [0.1, 0.07, 0.1], at: [0, 1.52, 0], sides: 6, color: look.skin },
    { shape: 'ball', size: [0.25, 0.27, 0.25], at: [0, 1.54, 0], color: look.skin },
    { shape: 'ball', size: [0.26, 0.14, 0.26], at: [0, 1.68, -0.015], color: look.hair },
    { shape: 'box', size: [0.05, 0.04, 0.05], at: [0, 1.63, 0.125], color: look.skin },
    ...hat(look),
  ];
  if (look.apron !== undefined) {
    body.push({ shape: 'box', size: [0.34, 0.62, 0.03], at: [0, 0.82, 0.135], color: look.apron });
  }
  if (look.vest !== undefined) {
    body.push({
      shape: 'cylinder',
      size: [0.47, 0.42, 0.3],
      at: [0, 1.06, 0],
      taper: 1.1,
      sides: 6,
      color: look.vest,
    });
  }
  if (look.glasses === true) {
    body.push({ shape: 'box', size: [0.2, 0.045, 0.02], at: [0, 1.66, 0.12], color: '#2b2b2b' });
  }
  return {
    body,
    legLeft: leg(look),
    legRight: leg(look),
    armLeft: arm(look),
    armRight: arm(look),
  };
}

/** Parts of a limb moved from its joint frame into the figure's frame. */
export function atJoint(parts: readonly Part[], joint: Triple): Part[] {
  return parts.map((part) => ({
    ...part,
    at: [part.at[0] + joint[0], part.at[1] + joint[1], part.at[2] + joint[2]],
  }));
}

/**
 * A figure that moves its right arm only (the Town characters): the body with legs and the
 * left arm in one piece, the right arm apart.
 */
export function standingFigure(look: Look): { readonly body: Part[]; readonly arm: Part[] } {
  const parts = figureParts(look);
  return {
    body: [
      ...parts.body,
      ...atJoint(parts.legLeft, JOINTS.hipLeft),
      ...atJoint(parts.legRight, JOINTS.hipRight),
      ...atJoint(parts.armLeft, JOINTS.shoulderLeft),
    ],
    arm: [...parts.armRight],
  };
}
