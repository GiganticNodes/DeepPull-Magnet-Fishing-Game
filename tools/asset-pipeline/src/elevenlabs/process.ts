import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

import type { AudioChannel, AudioJob } from './manifest.ts';
import { MIN_REQUEST_SECONDS, shortHash } from './manifest.ts';

/**
 * FFmpeg processing of the raw ElevenLabs files into the files the game ships (CLAUDE.md section
 * 10, docs/runbooks/sfx-elevenlabs.md section 2): MP3 at 44.1 kHz, true peaks at or below
 * -1 dBTP everywhere (a 0.5 dB margin for the MP3 encoder), silence trimmed off one-shots, loops
 * left whole so they still loop cleanly (the encoder's gapless header is kept).
 *
 * - Sound effects: peak normalized only, so a hover tick stays quieter than an explosion in
 *   loudness while every file uses the same headroom.
 * - Ambience: about -20 LUFS integrated, under the effects.
 * - Voice (spoken lines and barks): about -16 LUFS integrated, so every character speaks at the
 *   same level.
 */

/** The true peak every shipped file stays at or below, with the encoder margin. */
export const TARGET_TRUE_PEAK_DB = -1.5;
/** The ceiling the check enforces (CLAUDE.md section 10). */
export const MAX_TRUE_PEAK_DB = -1;

export const LOUDNESS_TARGET: Readonly<Record<AudioChannel, number | undefined>> = {
  sfx: undefined,
  ambience: -20,
  voice: -16,
};

export const SAMPLE_RATE = 44_100;

/** Below this integrated loudness a file is too short or quiet to measure; peak only. */
const UNMEASURABLE_LUFS = -70;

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

/** The gain stage after the trim: loudness normalization or a plain peak gain. */
export function gainFilter(channel: AudioChannel, measure: LoudnessMeasure): string {
  const target = LOUDNESS_TARGET[channel];
  const measurable = measure.integratedLufs > UNMEASURABLE_LUFS && Number.isFinite(measure.lra);
  if (target !== undefined && measurable) {
    return [
      `loudnorm=I=${target}:TP=${TARGET_TRUE_PEAK_DB}:LRA=11`,
      `measured_I=${measure.integratedLufs}`,
      `measured_TP=${measure.truePeakDb}`,
      `measured_LRA=${measure.lra}`,
      `measured_thresh=${measure.threshold}`,
      'linear=true',
    ].join(':');
  }
  const peak = Number.isFinite(measure.truePeakDb) ? measure.truePeakDb : TARGET_TRUE_PEAK_DB;
  return `volume=${(TARGET_TRUE_PEAK_DB - peak).toFixed(2)}dB`;
}

/** The encoder settings: voice in mono, everything else as generated. */
export function encodeArgs(channel: AudioChannel): string[] {
  return channel === 'voice'
    ? ['-ar', String(SAMPLE_RATE), '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '96k']
    : ['-ar', String(SAMPLE_RATE), '-c:a', 'libmp3lame', '-b:a', '128k'];
}

/** The key of the processing inputs: a changed raw file or setting is processed again. */
export function processingHash(job: AudioJob, rawHash: string): string {
  return shortHash({
    rawHash,
    trim: trimFilter(job),
    loudness: LOUDNESS_TARGET[job.channel],
    peak: TARGET_TRUE_PEAK_DB,
    encode: encodeArgs(job.channel),
  });
}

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

export function durationOf(tools: Tools, file: string): number {
  const { stdout } = run(tools.ffprobe, [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    file,
  ]);
  return Number(stdout.trim());
}

export function sampleRateOf(tools: Tools, file: string): number {
  const { stdout } = run(tools.ffprobe, [
    '-v',
    'error',
    '-select_streams',
    'a:0',
    '-show_entries',
    'stream=sample_rate',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    file,
  ]);
  return Number(stdout.trim());
}

export interface ProcessResult {
  readonly seconds: number;
  readonly truePeakDb: number;
  readonly integratedLufs: number | null;
}

/**
 * Trims, normalizes, and encodes one raw file into the shipped file. If the encoded file
 * overshoots the true peak ceiling, the gain is lowered by the overshoot and it is encoded again.
 */
export function processFile(tools: Tools, job: AudioJob, raw: string, out: string): ProcessResult {
  mkdirSync(path.dirname(out), { recursive: true });
  const trim = trimFilter(job);
  const first = measure(tools, raw, trim);
  let extraGain = 0;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const chain = [...trim, gainFilter(job.channel, first)];
    if (extraGain !== 0) chain.push(`volume=${extraGain.toFixed(2)}dB`);
    run(tools.ffmpeg, [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-i',
      raw,
      '-af',
      chain.join(','),
      ...encodeArgs(job.channel),
      out,
    ]);
    const result = measure(tools, out);
    if (result.truePeakDb <= MAX_TRUE_PEAK_DB) {
      return {
        seconds: durationOf(tools, out),
        truePeakDb: result.truePeakDb,
        integratedLufs: result.integratedLufs > UNMEASURABLE_LUFS ? result.integratedLufs : null,
      };
    }
    extraGain -= result.truePeakDb - TARGET_TRUE_PEAK_DB;
  }
  throw new Error(`${job.file}: the true peak stays above ${MAX_TRUE_PEAK_DB} dBTP`);
}
