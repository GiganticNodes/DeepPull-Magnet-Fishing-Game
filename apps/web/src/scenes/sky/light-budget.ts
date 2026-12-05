import type { Quality } from '../../systems/quality.ts';

/**
 * The real lights of the night per quality preset (ADR 0003: emissive lamps, plus at most a few
 * real lights near the camera). Every preset keeps real lights in the street lamps nearest the
 * camera and the beams of the player's headlamps: the runtime adaptation lowers the preset when
 * frames drop (`adaptive-quality.ts`), and a preset without them turned the night street black
 * at once (the lamps glowed but lit nothing, the vehicle body went dark under its own lamps).
 * Unshadowed lights under clustered lighting cost no draw call and no shader change, so the
 * presets differ only in how many lamps around the camera are lit. Pure.
 */
export interface NightLightBudget {
  /** Street lamps nearest the camera that hold a real point light. */
  readonly lampLights: number;
  /** True when the player's headlamps throw real spot light beams down the road. */
  readonly headlampBeams: boolean;
}

export const NIGHT_LIGHT_BUDGET: Readonly<Record<Quality, NightLightBudget>> = {
  low: { lampLights: 2, headlampBeams: true },
  medium: { lampLights: 2, headlampBeams: true },
  high: { lampLights: 4, headlampBeams: true },
};

/** The most street lamp lights any preset uses: the lights made once. */
export const MAX_LAMP_LIGHTS = Math.max(
  ...Object.values(NIGHT_LIGHT_BUDGET).map((budget) => budget.lampLights),
);
