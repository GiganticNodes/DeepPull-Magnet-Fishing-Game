import type { VolumeChannel } from '../../state/settings-store.ts';

/**
 * How the volume sliders of the settings become gains (PRD 16, 19: separate volume sliders).
 * Pure.
 */

/** The volume of each channel, 0 to 1, as the settings store holds it. */
export type Volumes = Readonly<Record<VolumeChannel, number>>;

/**
 * The gain of a channel for a slider value. Loudness is heard on a logarithmic scale, so a
 * linear slider would do little over its upper half; the square spreads it out (half the
 * slider is a quarter of the gain, about 12 dB down). Values outside 0 to 1 are clamped.
 */
export function channelGain(volume: number): number {
  if (!Number.isFinite(volume) || volume <= 0) return 0;
  const clamped = Math.min(1, volume);
  return clamped * clamped;
}

/** A muted channel plays nothing and loads none of its files. */
export function isAudible(volume: number): boolean {
  return channelGain(volume) > 0;
}
