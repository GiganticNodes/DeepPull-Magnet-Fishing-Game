import { isModuleLoadFailure } from '../app/boot.ts';

/**
 * Why the 3D world behind the HUD is not shown (bug 149). The world layer used to answer every
 * crash of the scene with nothing at all, so a scene that failed to load or a lost WebGL context
 * looked like an empty green page behind a working HUD. Each failure now has a short line and the
 * way "Reload the 3D view" brings the world back. Pure.
 *
 * - `unsupported`: the browser cannot create a WebGL 2 context (`WebglUnavailableError`).
 * - `module`: a file of the world did not load (an outdated or half written file); only a reload
 *   of the page fetches it again, because the browser keeps a failed module for the page's life.
 * - `context`: the WebGL context was lost and did not come back (`engine/host/context-loss.ts`).
 * - `crash`: the scene threw while it ran.
 */
export type WorldFailure = 'unsupported' | 'module' | 'context' | 'crash';

/** The failure a crash of the world's error boundary stands for. */
export function worldFailureOf(error: unknown): WorldFailure {
  if (error instanceof Error && error.name === 'WebglUnavailableError') return 'unsupported';
  if (isModuleLoadFailure(error)) return 'module';
  return 'crash';
}

/** True when "Reload the 3D view" reloads the page; otherwise it mounts a new world in place. */
export function reloadsPage(failure: WorldFailure): boolean {
  return failure === 'module' || failure === 'unsupported';
}

/** The line over the world area for each failure: short, and never the error itself. */
export const WORLD_FAILURE_TEXT: Readonly<Record<WorldFailure, string>> = {
  unsupported: 'This browser cannot show the 3D view. The panels still work.',
  module: 'The 3D view did not load.',
  context: 'The 3D view lost the graphics card.',
  crash: 'The 3D view stopped.',
};
