/**
 * How bright the fishing marker and the marks near the aim show at the hour (agent 51's note,
 * final audit 55). Both are unlit, so at full strength they shone like lamps on the dark night
 * water. They follow the street lamps' night share (`SkyLook.lampGlow`, 0 by day to 1 from dusk
 * to dawn) down to a floor that still reads clearly against moonlit water, like a painted float
 * would. The tone colors (clear, wait, blocked) keep their hue. Pure.
 */

/** The share of its daytime brightness the marker keeps at full night. */
export const MARKER_NIGHT_LEVEL = 0.34;

/** The brightness factor of the marker and the marks for a night share of `lampGlow`. */
export function markerBrightness(lampGlow: number): number {
  const night = Math.min(1, Math.max(0, Number.isFinite(lampGlow) ? lampGlow : 0));
  return 1 - (1 - MARKER_NIGHT_LEVEL) * night;
}
