import { create } from 'zustand';

import type { CameraPlacement, CameraPreset } from './commands.ts';

/**
 * The camera the development debug API asks for (`window.__deepPullDebug.camera`): a preset that
 * follows the player or the vehicle, or a fixed placement. `game` leaves the view to the game's
 * own cameras. Read by `scenes/DevDebug.tsx`. Development only.
 */
export type DevCameraView =
  | { readonly kind: 'preset'; readonly preset: CameraPreset }
  | { readonly kind: 'fixed'; readonly placement: CameraPlacement };

interface DevCameraState {
  readonly view: DevCameraView;
  readonly setView: (view: DevCameraView) => void;
}

export const useDevCamera = create<DevCameraState>()((set) => ({
  view: { kind: 'preset', preset: 'game' },
  setView(view) {
    set({ view });
  },
}));
