/**
 * Whether this browser can create the WebGL 2 context the engine draws with. React Three Fiber
 * threw from its canvas when the context failed, and the world layer's error boundary then showed
 * nothing; PlayCanvas reports the failure asynchronously instead. The host asks first and throws
 * during render, so the error boundary keeps working as before (ADR 0010).
 */

let known: boolean | undefined;

/** True when a WebGL 2 context can be created. The answer is measured once per page. */
export function webgl2Available(): boolean {
  if (known !== undefined) return known;
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2');
    known = context !== null;
    // Give the probe's context back at once: browsers allow only a few at a time.
    context?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    known = false;
  }
  return known;
}

/** Thrown during render when the device has no WebGL 2. */
export class WebglUnavailableError extends Error {
  constructor() {
    super('This browser cannot create a WebGL 2 context.');
    this.name = 'WebglUnavailableError';
  }
}
