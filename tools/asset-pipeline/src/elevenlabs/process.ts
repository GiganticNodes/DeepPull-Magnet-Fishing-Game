import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { AudioChannel, AudioJob } from './manifest.ts';
import { MIN_REQUEST_SECONDS, shortHash } from './manifest.ts';
import type { LevelTarget } from './sfx-inventory.ts';

/**
 * FFmpeg processing of the raw ElevenLabs files into the files the game ships (CLAUDE.md section
 * 10, docs/runbooks/sfx-elevenlabs.md section 2): MP3 at 44.1 kHz, every file at the integrated
 * loudness of its category (`CATEGORY_LEVEL` in `sfx-inventory.ts`) under its true peak ceiling,
 * silence trimmed off one-shots, loops crossfaded at the loop point so the seam is continuous.
 *
 * - Sound effects and ambience: one linear gain per file to the category level (natural dynamics
 *   kept). When the level and the peak ceiling conflict, the ceiling wins and the file stays
 *   quieter. Short one-shots are measured padded with silence to one second, so a 0.2 s click has
 *   a loudness (silent blocks fall under the R128 gates and do not dilute it).
 * - Voice (spoken lines and barks): speech peaks far above its average, so a plain gain would stop
 *   short of the target under the peak ceiling, and loudnorm's dynamic mode falls back to one
 *   gain on clips under 3 s (most lines). Voice (`DYNAMIC_CHANNELS`) is therefore shaped like a
 *   voice-over: a gentle compressor, the gain to the target, and a lookahead limiter run at four
 *   times the sample rate so it catches the true peaks.
 * - Loops: decoded, the last `loopCrossfadeSeconds` blended over the first with equal power
 *   curves (the file gets that much shorter), encoded, then decoded again and checked at the seam
 *   (`seamCheck`): the step from the last sample to the first must look like any other step.
 */

/** How far under its ceiling a file's measured true peak is aimed (the MP3 encoder overshoots). */
export const PEAK_MARGIN_DB = 0.5;
/** The ceiling of every shipped file (CLAUDE.md section 10); impacts use a lower one. */
export const MAX_TRUE_PEAK_DB = -1;
/** The voice limiter's target true peak (the voice ceiling less the margin). */
export const TARGET_TRUE_PEAK_DB = MAX_TRUE_PEAK_DB - PEAK_MARGIN_DB;

export const SAMPLE_RATE = 44_100;

/** Channels compressed and limited to their loudness target instead of one linear gain. */
export const DYNAMIC_CHANNELS: ReadonlySet<AudioChannel> = new Set(['voice']);

/** The voice compressor: 3 to 1 above -20 dBFS, soft knee, quick enough for syllables. */
export const VOICE_COMPRESSOR = 'acompressor=threshold=0.1:ratio=3:attack=5:release=80:knee=3';

/** The limiter ceiling, linear: half a decibel under the target true peak (-2 dBFS). */
const LIMIT = Math.pow(10, (TARGET_TRUE_PEAK_DB - 0.5) / 20).toFixed(3);
/** Four times oversampled, so the limiter sees the true peaks between the samples. */
const OVERSAMPLED_RATE = 176_400;

/** Below this integrated loudness a file is too short or quiet to measure. */
const UNMEASURABLE_LUFS = -70;

/** Crest factor (true peak over loudness) assumed for a file that cannot be measured. */
const ASSUMED_CREST_DB = 14;

/** One-shots are measured padded to this length (R128 needs 400 ms blocks). */
export const MEASURE_PAD = 'apad=whole_dur=1';

/** Bumped when the loop treatment changes, so every loop is processed again. */
const LOOP_VERSION = 1;

/** Silence trim of a one-shot: the start at -50 dB, the tail at -60 dB so a decay survives. */
export function trimFilter(job: AudioJob): string[] {
  if (job.loop) return [];
  const filters = [
    'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.01:detection=peak',
    'areverse',
    'silenceremove=start_periods=1:start_threshold=-60dB:start_silence=0.05:detection=peak',
    'areverse',
    'afade=t=in:d=0.004',
  ];
  // The API's shortest request is 0.5 s: a sound the game wants shorter is cut to 1.5 times its
  // target with a short fade, so a UI tick does not carry half a second of tail.
  const target = job.targetSeconds;
  if (target !== undefined && target < MIN_REQUEST_SECONDS) {
    const end = Math.max(0.2, target * 1.5);
    filters.push(`atrim=end=${end.toFixed(3)}`, `afade=t=out:st=${(end - 0.04).toFixed(3)}:d=0.04`);
  }
  return filters;
}

export interface LoudnessMeasure {
  readonly integratedLufs: number;
  readonly truePeakDb: number;
  readonly lra: number;
  readonly threshold: number;
}

/** Parses the JSON block that `loudnorm=print_format=json` prints at the end of stderr. */
export function parseLoudnorm(stderr: string): LoudnessMeasure {
  const start = stderr.lastIndexOf('{');
  const end = stderr.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('FFmpeg printed no loudnorm measurement');
  const data = JSON.parse(stderr.slice(start, end + 1)) as Record<string, string>;
  const num = (value: string | undefined): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : -Infinity;
  };
  return {
    integratedLufs: num(data.input_i),
    truePeakDb: num(data.input_tp),
    lra: num(data.input_lra),
    threshold: num(data.input_thresh),
  };
}

/** What shapes a file before its gain: the trim, and the compressor on the dynamic channels. */
export function shapeFilter(job: AudioJob): string[] {
  const trim = trimFilter(job);
  return DYNAMIC_CHANNELS.has(job.channel) ? [...trim, VOICE_COMPRESSOR] : trim;
}

/** The filters a file is measured through: its shaping, and the padding of one-shots. */
export function measureFilter(job: AudioJob): string[] {
  return job.loop ? shapeFilter(job) : [...shapeFilter(job), MEASURE_PAD];
}

function measurable(measure: LoudnessMeasure): boolean {
  return measure.integratedLufs > UNMEASURABLE_LUFS && Number.isFinite(measure.lra);
}

/**
 * The linear gain (dB) that brings a file to its level: the loudness target, unless that would
 * push the true peak over the ceiling less the margin. A file that cannot be measured is aimed at
 * a peak of the target plus a typical crest factor, under the same ceiling.
 */
export function linearGainDb(level: LevelTarget, measure: LoudnessMeasure): number {
  const peak = Number.isFinite(measure.truePeakDb) ? measure.truePeakDb : -PEAK_MARGIN_DB;
  const peakRoom = level.truePeakDb - PEAK_MARGIN_DB - peak;
  if (measurable(measure)) return Math.min(level.lufs - measure.integratedLufs, peakRoom);
  return Math.min(level.lufs + ASSUMED_CREST_DB - peak, peakRoom);
}

/** The gain stage after the shaping: the voice chain, or one linear gain. */
export function gainFilter(job: AudioJob, measure: LoudnessMeasure): string {
  if (DYNAMIC_CHANNELS.has(job.channel) && measurable(measure)) {
    return [
      `volume=${(job.level.lufs - measure.integratedLufs).toFixed(2)}dB`,
      `aresample=${OVERSAMPLED_RATE}`,
      `alimiter=limit=${LIMIT}:level=false:latency=true:attack=2:release=40`,
      `aresample=${SAMPLE_RATE}`,
    ].join(',');
  }
  return `volume=${linearGainDb(job.level, measure).toFixed(2)}dB`;
}

/** The encoder settings: voice in mono, everything else as generated. */
export function encodeArgs(channel: AudioChannel): string[] {
  return channel === 'voice'
    ? ['-ar', String(SAMPLE_RATE), '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '96k']
    : ['-ar', String(SAMPLE_RATE), '-c:a', 'libmp3lame', '-b:a', '128k'];
}

/** The crossfade at the loop point: 8 percent of the loop, between 50 ms and 750 ms. */
export function loopCrossfadeSeconds(seconds: number): number {
  return Math.min(0.75, Math.max(0.05, seconds * 0.08));
}

/** The key of the processing inputs: a changed raw file or setting is processed again. */
export function processingHash(job: AudioJob, rawHash: string): string {
  return shortHash({
    rawHash,
    trim: shapeFilter(job),
    level: job.level,
    margin: PEAK_MARGIN_DB,
    encode: encodeArgs(job.channel),
    ...(DYNAMIC_CHANNELS.has(job.channel) ? { loudnessMode: 'compressed-limited' } : {}),
    ...(job.loop ? { loop: LOOP_VERSION, measure: 'padded' } : { measure: MEASURE_PAD }),
  });
}

// Loops: pure sample work, tested without FFmpeg.

/**
 * Crossfades the end of an interleaved loop into its start: the last `fadeFrames` frames are
 * blended over the first ones (equal power) and dropped from the end. The result ends on the
 * frame just before the blended region began in the source, and starts on that region's first
 * frame, so playing it end to start is continuous.
 */
export function crossfadeLoop(
  samples: Float32Array,
  channels: number,
  fadeFrames: number,
): Float32Array {
  const frames = Math.floor(samples.length / channels);
  const fade = Math.min(Math.max(0, Math.floor(fadeFrames)), Math.floor(frames / 2));
  if (fade === 0) return samples.slice(0, frames * channels);
  const outFrames = frames - fade;
  const out = new Float32Array(outFrames * channels);
  out.set(samples.subarray(0, outFrames * channels));
  const tail = (frames - fade) * channels;
  for (let frame = 0; frame < fade; frame += 1) {
    const t = (frame + 0.5) / fade;
    const fadeIn = Math.sin((t * Math.PI) / 2);
    const fadeOut = Math.cos((t * Math.PI) / 2);
    for (let channel = 0; channel < channels; channel += 1) {
      const index = frame * channels + channel;
      out[index] = (samples[index] ?? 0) * fadeIn + (samples[tail + index] ?? 0) * fadeOut;
    }
  }
  return out;
}

export interface SeamCheck {
  /** The largest step between the last and the first frame, over the channels (full scale 1). */
  readonly jump: number;
  /** The 99.9th percentile of every sample to sample step of the file. */
  readonly typicalStep: number;
  /** The level difference between the last and the first 100 ms (dB, absolute). */
  readonly levelDb: number;
  /** The 95th percentile of the level differences between neighboring 100 ms windows (dB). */
  readonly typicalLevelDb: number;
  readonly ok: boolean;
}

/**
 * The seam passes when its step is no larger than the file's own large steps, and the level of
 * the last and first 100 ms differ by no more than this, or no more than neighboring windows
 * elsewhere in the file usually do (plus 1 dB): sparse loops such as drips or lapping waves swing
 * far between windows on their own, while a loop that fades out or cuts in stands out.
 */
export const SEAM_MAX_LEVEL_DB = 6;

/** Checks the continuity of a loop where its end meets its start. */
export function seamCheck(samples: Float32Array, channels: number, rate: number): SeamCheck {
  const frames = Math.floor(samples.length / channels);
  if (frames < 2) return { jump: 0, typicalStep: 0, levelDb: 0, typicalLevelDb: 0, ok: false };
  let jump = 0;
  for (let channel = 0; channel < channels; channel += 1) {
    const last = samples[(frames - 1) * channels + channel] ?? 0;
    const first = samples[channel] ?? 0;
    jump = Math.max(jump, Math.abs(first - last));
  }
  const steps = new Float32Array((frames - 1) * channels);
  for (let index = channels; index < frames * channels; index += 1) {
    steps[index - channels] = Math.abs((samples[index] ?? 0) - (samples[index - channels] ?? 0));
  }
  steps.sort();
  const typicalStep = steps[Math.min(steps.length - 1, Math.floor(steps.length * 0.999))] ?? 0;
  const window = Math.max(1, Math.min(Math.floor(rate * 0.1), Math.floor(frames / 4)));
  const rms = (from: number) => {
    let sum = 0;
    for (let index = from * channels; index < (from + window) * channels; index += 1) {
      const value = samples[index] ?? 0;
      sum += value * value;
    }
    return Math.sqrt(sum / (window * channels));
  };
  const floor = 1e-5;
  const difference = (a: number, b: number) =>
    Math.abs(20 * Math.log10(Math.max(a, floor) / Math.max(b, floor)));
  const levelDb = difference(rms(0), rms(frames - window));
  const levels: number[] = [];
  for (let from = 0; from + window <= frames; from += window) levels.push(rms(from));
  const differences = levels.slice(1).map((level, index) => difference(level, levels[index] ?? 0));
  differences.sort((a, b) => a - b);
  const typicalLevelDb =
    differences[Math.min(differences.length - 1, Math.floor(differences.length * 0.95))] ?? 0;
  const ok =
    jump <= Math.max(typicalStep * 1.5, 1e-3) &&
    levelDb <= Math.max(SEAM_MAX_LEVEL_DB, typicalLevelDb + 1);
  return { jump, typicalStep, levelDb, typicalLevelDb, ok };
}

/** A loop started `frame` frames later: still the same seamless circle, with its seam moved. */
export function rotateLoop(samples: Float32Array, channels: number, frame: number): Float32Array {
  const frames = Math.floor(samples.length / channels);
  const start = (((Math.floor(frame) % frames) + frames) % frames) * channels;
  const out = new Float32Array(frames * channels);
  out.set(samples.subarray(start, frames * channels));
  out.set(samples.subarray(0, start), frames * channels - start);
  return out;
}

/**
 * The frame where a loop's seam disturbs least: the boundary between the two neighboring 100 ms
 * windows whose levels are closest (used when the crossfaded loop's own seam fails the check,
 * for example a lapping wave that starts right at the loop point).
 */
export function calmestBoundary(samples: Float32Array, channels: number, rate: number): number {
  const frames = Math.floor(samples.length / channels);
  const window = Math.max(1, Math.floor(rate * 0.1));
  const levels: number[] = [];
  for (let from = 0; from + window <= frames; from += window) {
    let sum = 0;
    for (let index = from * channels; index < (from + window) * channels; index += 1) {
      const value = samples[index] ?? 0;
      sum += value * value;
    }
    levels.push(10 * Math.log10(Math.max(sum / (window * channels), 1e-10)));
  }
  let best = 0;
  let bestDifference = Infinity;
  for (let index = 1; index < levels.length; index += 1) {
    const difference = Math.abs((levels[index] ?? 0) - (levels[index - 1] ?? 0));
    if (difference < bestDifference) {
      bestDifference = difference;
      best = index * window;
    }
  }
  return best;
}

/** A 32-bit float WAV file of interleaved samples. */
export function floatWav(samples: Float32Array, channels: number, rate: number): Buffer {
  const data = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(3, 20); // IEEE float
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * channels * 4, 28);
  header.writeUInt16LE(channels * 4, 32);
  header.writeUInt16LE(32, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

// FFmpeg.

export interface Tools {
  readonly ffmpeg: string;
  readonly ffprobe: string;
}

/** FFmpeg from `FFMPEG_PATH` (or PATH), and ffprobe next to it. */
export function resolveTools(env: Readonly<Record<string, string | undefined>>): Tools {
  const ffmpeg =
    env.FFMPEG_PATH !== undefined && env.FFMPEG_PATH !== '' ? env.FFMPEG_PATH : 'ffmpeg';
  const sibling = path.join(
    path.dirname(ffmpeg),
    process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe',
  );
  const ffprobe = ffmpeg !== 'ffmpeg' && existsSync(sibling) ? sibling : 'ffprobe';
  return { ffmpeg, ffprobe };
}

function run(command: string, args: readonly string[]): { stdout: string; stderr: string } {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${path.basename(command)} failed (${result.status}): ${result.stderr.slice(-600)}`,
    );
  }
  return { stdout: result.stdout, stderr: result.stderr };
}

/** Measures loudness and true peak of a file after an optional filter chain. */
export function measure(
  tools: Tools,
  file: string,
  filters: readonly string[] = [],
): LoudnessMeasure {
  const chain = [...filters, 'loudnorm=print_format=json'].join(',');
  const { stderr } = run(tools.ffmpeg, [
    '-hide_banner',
    '-nostats',
    '-i',
    file,
    '-af',
    chain,
    '-f',
    'null',
    '-',
  ]);
  return parseLoudnorm(stderr);
}

function probe(tools: Tools, file: string, entry: string): string {
  const { stdout } = run(tools.ffprobe, [
    '-v',
    'error',
    '-select_streams',
    'a:0',
    '-show_entries',
    entry,
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    file,
  ]);
  return stdout.trim();
}

export function durationOf(tools: Tools, file: string): number {
  return Number(probe(tools, file, 'format=duration'));
}

export function sampleRateOf(tools: Tools, file: string): number {
  return Number(probe(tools, file, 'stream=sample_rate'));
}

export function channelsOf(tools: Tools, file: string): number {
  return Number(probe(tools, file, 'stream=channels'));
}

/** Decodes a file to interleaved 32-bit float samples at 44.1 kHz. */
export function decodePcm(tools: Tools, file: string, channels: number): Float32Array {
  const result = spawnSync(
    tools.ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      file,
      '-f',
      'f32le',
      '-acodec',
      'pcm_f32le',
      '-ac',
      String(channels),
      '-ar',
      String(SAMPLE_RATE),
      'pipe:1',
    ],
    { maxBuffer: 512 * 1024 * 1024 },
  );
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) throw new Error(`ffmpeg could not decode ${path.basename(file)}`);
  const bytes = result.stdout;
  const copy = new Uint8Array(bytes.length - (bytes.length % 4));
  copy.set(bytes.subarray(0, copy.length));
  return new Float32Array(copy.buffer);
}

/** A raw file whose true peak stays under this holds no usable sound. */
export const SILENT_PEAK_DB = -60;

/** Whether a measured file is silent: the API sometimes answers a soft prompt with silence. */
export function isSilent(measured: LoudnessMeasure): boolean {
  return !Number.isFinite(measured.truePeakDb) || measured.truePeakDb < SILENT_PEAK_DB;
}

export interface ProcessResult {
  readonly seconds: number;
  readonly truePeakDb: number;
  readonly integratedLufs: number | null;
  readonly targetLufs: number;
  readonly crossfadeSeconds?: number;
  readonly seam?: {
    readonly jump: number;
    readonly typicalStep: number;
    readonly levelDb: number;
    readonly typicalLevelDb: number;
  };
}

/**
 * Trims (one-shots) or crossfades (loops), normalizes, and encodes one raw file into the shipped
 * file. If the encoded file overshoots its true peak ceiling, the gain is lowered by the overshoot
 * and it is encoded again. A loop whose encoded seam fails the check fails the file.
 */
export function processFile(tools: Tools, job: AudioJob, raw: string, out: string): ProcessResult {
  mkdirSync(path.dirname(out), { recursive: true });
  const whole = measure(tools, raw, job.loop ? [] : [MEASURE_PAD]);
  if (isSilent(whole)) {
    throw new Error(
      `${job.file}: the raw file is silent (peak ${whole.truePeakDb.toFixed(1)} dBTP); generate it again with --force or a changed prompt`,
    );
  }
  let source = raw;
  let scratch: string | undefined;
  let crossfadeSeconds: number | undefined;
  let channels = 0;
  try {
    if (job.loop) {
      channels = channelsOf(tools, raw);
      const decoded = decodePcm(tools, raw, channels);
      crossfadeSeconds = loopCrossfadeSeconds(decoded.length / channels / SAMPLE_RATE);
      let looped = crossfadeLoop(decoded, channels, Math.round(crossfadeSeconds * SAMPLE_RATE));
      if (!seamCheck(looped, channels, SAMPLE_RATE).ok) {
        looped = rotateLoop(looped, channels, calmestBoundary(looped, channels, SAMPLE_RATE));
      }
      scratch = mkdtempSync(path.join(tmpdir(), 'deeppull-loop-'));
      source = path.join(scratch, `${job.file}.wav`);
      writeFileSync(source, floatWav(looped, channels, SAMPLE_RATE));
    }
    const shape = shapeFilter(job);
    const first = measure(tools, source, measureFilter(job));
    const ceiling = job.level.truePeakDb;
    let extraGain = 0;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const chain = [...shape, gainFilter(job, first)];
      if (extraGain !== 0) chain.push(`volume=${extraGain.toFixed(2)}dB`);
      run(tools.ffmpeg, [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-i',
        source,
        '-af',
        chain.join(','),
        ...encodeArgs(job.channel),
        out,
      ]);
      const result = measure(tools, out, job.loop ? [] : [MEASURE_PAD]);
      if (result.truePeakDb <= ceiling) {
        let seam: SeamCheck | undefined;
        if (job.loop) {
          seam = seamCheck(decodePcm(tools, out, channels), channels, SAMPLE_RATE);
          if (!seam.ok) {
            throw new Error(
              `${job.file}: the loop seam fails (step ${seam.jump.toFixed(4)} against ${seam.typicalStep.toFixed(4)}, level ${seam.levelDb.toFixed(1)} dB against ${seam.typicalLevelDb.toFixed(1)} dB)`,
            );
          }
        }
        return {
          seconds: durationOf(tools, out),
          truePeakDb: result.truePeakDb,
          integratedLufs: result.integratedLufs > UNMEASURABLE_LUFS ? result.integratedLufs : null,
          targetLufs: job.level.lufs,
          ...(crossfadeSeconds === undefined ? {} : { crossfadeSeconds }),
          ...(seam === undefined
            ? {}
            : {
                seam: {
                  jump: Number(seam.jump.toFixed(5)),
                  typicalStep: Number(seam.typicalStep.toFixed(5)),
                  levelDb: Number(seam.levelDb.toFixed(2)),
                  typicalLevelDb: Number(seam.typicalLevelDb.toFixed(2)),
                },
              }),
        };
      }
      extraGain -= result.truePeakDb - (ceiling - PEAK_MARGIN_DB);
    }
    throw new Error(`${job.file}: the true peak stays above ${ceiling} dBTP`);
  } finally {
    if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
  }
}
