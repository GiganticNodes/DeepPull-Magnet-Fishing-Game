/**
 * Short sounds made in the browser for the feel of fishing and of rewards (bug 157), the way
 * `friction-noise.ts` stands in for the brake pads: nothing is downloaded and no new recording is
 * needed. Each is keyless (noise, clicks, sub thumps, or random high pings), so it never clashes
 * with the key of a jingle it is laid under:
 *
 * - `plunge`: the low body of a magnet going into the water, under the recorded splash.
 * - `coin`: one metallic clink of a coin, for value ticks and the coins of a sale.
 * - `shimmer`: a scatter of tiny high pings, the sparkle under a Rare or better jingle.
 * - `boom`: a deep soft impact under an Epic or Legendary reveal.
 * - `rasp`: the rope drawn through the gloves on each pull of the hands.
 * - `heartbeat`: one low "lub-dub", the anticipation while a long pull waits for its result.
 *
 * The renders are pure (a sample rate and a seeded random in, samples out) and tested; the
 * buffers are made once per audio context and variant. Every render peaks at `SYNTH_PEAK` or
 * under, so the effects limiter has headroom when they stack with the recordings.
 */

export type SynthSound = 'plunge' | 'coin' | 'shimmer' | 'boom' | 'rasp' | 'heartbeat';

export const SYNTH_SOUNDS = [
  'plunge',
  'coin',
  'shimmer',
  'boom',
  'rasp',
  'heartbeat',
] as const satisfies readonly SynthSound[];

/** The highest sample of any render, linear (about -6 dBFS). */
export const SYNTH_PEAK = 0.5;

/** Seconds each render lasts. */
export const SYNTH_SECONDS: Readonly<Record<SynthSound, number>> = {
  plunge: 0.6,
  coin: 0.22,
  shimmer: 1.1,
  boom: 1.2,
  rasp: 0.24,
  heartbeat: 0.62,
};

/** Variants of each sound (a coin rings at one of three pitches, a rasp has two grains). */
export const SYNTH_VARIANTS: Readonly<Record<SynthSound, number>> = {
  plunge: 1,
  coin: 3,
  shimmer: 2,
  boom: 1,
  rasp: 2,
  heartbeat: 1,
};

/** A small seeded random, so a variant always renders the same samples. */
export function seeded(seed: number): () => number {
  let state = (seed * 2_654_435_761 + 0x9e3779b9) >>> 0;
  return () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4_294_967_296;
  };
}

/** Scales `out` so its highest sample is `peak`. */
function normalize(out: Float32Array, peak: number): Float32Array {
  let max = 0;
  for (const sample of out) max = Math.max(max, Math.abs(sample));
  if (max <= 0) return out;
  const scale = peak / max;
  for (let index = 0; index < out.length; index += 1) out[index] = (out[index] ?? 0) * scale;
  return out;
}

/** A short linear fade in over `seconds` and out over the last `seconds`, against clicks. */
function edges(out: Float32Array, rate: number, seconds = 0.003): Float32Array {
  const n = Math.min(Math.floor(seconds * rate), Math.floor(out.length / 2));
  for (let index = 0; index < n; index += 1) {
    const share = index / n;
    out[index] = (out[index] ?? 0) * share;
    const tail = out.length - 1 - index;
    out[tail] = (out[tail] ?? 0) * share;
  }
  return out;
}

/** A sine sweep from `from` to `to` hertz with an exponential decay, added into `out`. */
function addSweep(
  out: Float32Array,
  rate: number,
  start: number,
  from: number,
  to: number,
  sweepSeconds: number,
  decaySeconds: number,
  amplitude: number,
): void {
  let phase = 0;
  const first = Math.floor(start * rate);
  for (let index = first; index < out.length; index += 1) {
    const t = (index - first) / rate;
    const share = Math.min(1, t / sweepSeconds);
    const frequency = from * (to / from) ** share;
    phase += (2 * Math.PI * frequency) / rate;
    const attack = Math.min(1, t / 0.004);
    out[index] =
      (out[index] ?? 0) + amplitude * attack * Math.exp(-t / decaySeconds) * Math.sin(phase);
  }
}

/** Low-passed noise with an exponential decay, added into `out` (a one-pole filter). */
function addNoise(
  out: Float32Array,
  rate: number,
  random: () => number,
  cutoff: number,
  decaySeconds: number,
  amplitude: number,
  highpass = 0,
): void {
  const a = Math.exp((-2 * Math.PI * cutoff) / rate);
  const h = highpass > 0 ? Math.exp((-2 * Math.PI * highpass) / rate) : 0;
  let low = 0;
  let slow = 0;
  for (let index = 0; index < out.length; index += 1) {
    const t = index / rate;
    low = (1 - a) * (random() * 2 - 1) + a * low;
    slow = (1 - h) * low + h * slow;
    const band = highpass > 0 ? low - slow : low;
    out[index] = (out[index] ?? 0) + amplitude * Math.exp(-t / decaySeconds) * band;
  }
}

/** Renders one variant of a sound at `rate` samples per second. Pure. */
export function renderSynth(sound: SynthSound, rate: number, variant = 0): Float32Array {
  const out = new Float32Array(Math.max(1, Math.floor(SYNTH_SECONDS[sound] * rate)));
  const random = seeded(SYNTH_SOUNDS.indexOf(sound) * 97 + variant * 13 + 1);
  switch (sound) {
    case 'plunge':
      // The water closing over the magnet: a falling sub tone and a dull rush.
      addSweep(out, rate, 0, 110, 42, 0.32, 0.2, 1);
      addNoise(out, rate, random, 380, 0.12, 0.9);
      break;
    case 'coin': {
      // Inharmonic partials of a small struck disc, with a tick of the strike.
      const base = [2_420, 2_780, 3_150][variant % 3] ?? 2_420;
      const partials: readonly (readonly [number, number, number])[] = [
        [1, 1, 0.11],
        [2.76, 0.55, 0.07],
        [5.4, 0.3, 0.045],
        [8.93, 0.16, 0.03],
      ];
      for (const [ratio, amplitude, decay] of partials) {
        const frequency = base * ratio;
        if (frequency >= rate / 2) continue;
        for (let index = 0; index < out.length; index += 1) {
          const t = index / rate;
          out[index] =
            (out[index] ?? 0) +
            amplitude * Math.exp(-t / decay) * Math.sin(2 * Math.PI * frequency * t);
        }
      }
      addNoise(out, rate, random, 9_000, 0.002, 0.6, 2_000);
      break;
    }
    case 'shimmer': {
      // A spray of tiny pings at random high pitches, thinning out as it fades.
      const grains = 46;
      for (let grain = 0; grain < grains; grain += 1) {
        const share = grain / grains;
        const start = (share ** 1.6 * 0.85 + random() * 0.04) * SYNTH_SECONDS.shimmer * 0.9;
        const frequency = Math.min(rate * 0.45, 3_800 + random() * 5_200);
        const amplitude = (1 - share * 0.75) * (0.5 + random() * 0.5);
        const first = Math.floor(start * rate);
        for (let index = first; index < out.length; index += 1) {
          const t = (index - first) / rate;
          if (t > 0.25) break;
          out[index] =
            (out[index] ?? 0) +
            amplitude *
              Math.min(1, t / 0.002) *
              Math.exp(-t / 0.06) *
              Math.sin(2 * Math.PI * frequency * t);
        }
      }
      break;
    }
    case 'boom':
      // A deep, soft hit: a long sub sweep and a low rumble.
      addSweep(out, rate, 0, 78, 34, 0.6, 0.45, 1);
      addNoise(out, rate, random, 160, 0.35, 1.4);
      break;
    case 'rasp':
      // Rope fibers drawn through a glove: band-passed noise that swells and fades.
      for (let index = 0; index < out.length; index += 1) out[index] = 0;
      addNoise(out, rate, random, 2_600 + variant * 500, 10, 1, 700);
      for (let index = 0; index < out.length; index += 1) {
        const t = index / out.length;
        out[index] =
          (out[index] ?? 0) * Math.sin(Math.PI * t) ** 1.5 * (0.75 + 0.25 * Math.sin(t * 40));
      }
      break;
    case 'heartbeat':
      // Lub, then a softer dub.
      addSweep(out, rate, 0, 62, 44, 0.08, 0.06, 1);
      addSweep(out, rate, 0.26, 70, 48, 0.08, 0.05, 0.7);
      break;
  }
  return normalize(edges(out, rate), SYNTH_PEAK);
}

const made = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

/**
 * The buffer of one variant of a sound in `context`, made once, or undefined where the context
 * cannot make buffers (tests, very old browsers): the layer then stays silent.
 */
export function synthBuffer(
  context: BaseAudioContext,
  sound: SynthSound,
  variant = 0,
): AudioBuffer | undefined {
  const make = (context as { createBuffer?: BaseAudioContext['createBuffer'] }).createBuffer;
  if (make === undefined) return undefined;
  let cache = made.get(context);
  if (cache === undefined) {
    cache = new Map();
    made.set(context, cache);
  }
  const index = Math.abs(Math.floor(variant)) % SYNTH_VARIANTS[sound];
  const key = `${sound}:${index}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const rate = context.sampleRate;
  const samples = renderSynth(sound, rate, index);
  const buffer = make.call(context, 1, samples.length, rate);
  buffer.getChannelData(0).set(samples);
  cache.set(key, buffer);
  return buffer;
}
