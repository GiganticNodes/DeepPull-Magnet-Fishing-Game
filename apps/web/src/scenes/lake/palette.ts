import type { PerLake } from '@deeppull/game-data';

/** The colors of a lake scene. They are flat: the scene uses no textures. */
export interface LakePalette {
  readonly sky: string;
  /** Water of the Shore zone. */
  readonly shallows: string;
  /** Water of the Mid zone. */
  readonly midwater: string;
  /** Water of the Deep zone. */
  readonly depths: string;
  readonly bank: string;
  readonly land: string;
  /** The shapes on the far bank: trees, roofs, or rock. */
  readonly backdrop: string;
}

/** One palette per lake, in lake order: Village Pond, Forest Lake, City River, Quarry Lake. */
export const LAKE_PALETTES: PerLake<LakePalette> = [
  {
    sky: '#bfe3ee',
    shallows: '#5fa9b8',
    midwater: '#3f8799',
    depths: '#2a6577',
    bank: '#d9c58f',
    land: '#7fb069',
    backdrop: '#4c8a4a',
  },
  {
    sky: '#b5d6c3',
    shallows: '#4f9a8c',
    midwater: '#39776d',
    depths: '#26564f',
    bank: '#8b7a55',
    land: '#4f8a4b',
    backdrop: '#2f5d34',
  },
  {
    sky: '#c9d3dc',
    shallows: '#6f97a8',
    midwater: '#527a8c',
    depths: '#3a5c6c',
    bank: '#9aa0a6',
    land: '#7d8a80',
    backdrop: '#5b6670',
  },
  {
    sky: '#d8cfc2',
    shallows: '#4a8fa6',
    midwater: '#346f86',
    depths: '#204f63',
    bank: '#a8998a',
    land: '#8c8073',
    backdrop: '#6e6258',
  },
];

/** Colors every lake shares: the gear of the angler and the marks on the water. */
export const GEAR_COLORS = {
  jetty: '#8a6a45',
  rod: '#3b2f25',
  cable: '#20262b',
  magnet: '#c8553d',
  magnetCap: '#d9dde0',
  catch: '#e0b354',
  defused: '#5fa56b',
  blast: '#ffb347',
  target: '#f4e3a1',
  ripple: '#eaf4f1',
  gridLine: '#eaf4f1',
} as const;
