/**
 * A seamless loop of soft friction noise, made in the browser: the rub of brake pads on their
 * discs is broadband noise shaped by the disc's speed, so pink noise through a band-pass
 * (`VehicleAudio` steers the band with the speed) stands in for the pads' recording until
 * `brake-pad-loop` is generated (runbook section 5). Made once per audio context; nothing is
 * downloaded. Its level sits near the tire loops' (-26 LUFS), so the mix holds either way.
 */

/** Seconds of noise in the loop. */
export const FRICTION_SECONDS = 2;
/** The loop's RMS level, linear (about -26 dBFS). */
export const FRICTION_RMS = 0.05;
/** Seconds of the end faded into the start. */
const CROSSFADE_SECONDS = 0.08;

const made = new WeakMap<BaseAudioContext, AudioBuffer>();

/** Fills `out` with pink noise (Paul Kellet's filter over white noise), RMS `FRICTION_RMS`. */
export function fillPinkNoise(out: Float32Array, random: () => number = Math.random): void {
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let sum = 0;
  for (let index = 0; index < out.length; index += 1) {
    const white = random() * 2 - 1;
    b0 = 0.99765 * b0 + white * 0.099046;
    b1 = 0.963 * b1 + white * 0.2965164;
    b2 = 0.57 * b2 + white * 1.0526913;
    const pink = b0 + b1 + b2 + white * 0.1848;
    out[index] = pink;
    sum += pink * pink;
  }
  const rms = Math.sqrt(sum / Math.max(1, out.length));
  const scale = rms > 0 ? FRICTION_RMS / rms : 0;
  for (let index = 0; index < out.length; index += 1) out[index] = (out[index] ?? 0) * scale;
}

/** The friction loop of `context`, or undefined where the context cannot make buffers. */
export function frictionNoise(
  context: BaseAudioContext,
  random: () => number = Math.random,
): AudioBuffer | undefined {
  const cached = made.get(context);
  if (cached !== undefined) return cached;
  const make = (context as { createBuffer?: BaseAudioContext['createBuffer'] }).createBuffer;
  if (make === undefined) return undefined;
  const rate = context.sampleRate;
  const fade = Math.floor(CROSSFADE_SECONDS * rate);
  const length = Math.floor(FRICTION_SECONDS * rate);
  const raw = new Float32Array(length + fade);
  fillPinkNoise(raw, random);
  const buffer = make.call(context, 1, length, rate);
  const data = buffer.getChannelData(0);
  for (let index = 0; index < length; index += 1) data[index] = raw[index] ?? 0;
  for (let index = 0; index < fade; index += 1) {
    const t = (index + 0.5) / fade;
    data[index] =
      (raw[index] ?? 0) * Math.sin((t * Math.PI) / 2) +
      (raw[length + index] ?? 0) * Math.cos((t * Math.PI) / 2);
  }
  made.set(context, buffer);
  return buffer;
}
