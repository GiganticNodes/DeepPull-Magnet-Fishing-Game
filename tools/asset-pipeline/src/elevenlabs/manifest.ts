import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { VOICE_LINES, type CharacterId } from '@deeppull/game-data';

import type { SoundRequest, SpeechRequest } from './api.ts';
import {
  CATEGORY_LEVEL,
  SFX_INVENTORY,
  fullPrompt,
  levelOf,
  type LevelTarget,
  type SfxCategory,
  type SfxChannel,
  type SfxEntry,
  type SfxGroup,
} from './sfx-inventory.ts';
import { TTS_MODEL, VOICE_CAST } from './voice-cast.ts';

/**
 * The generation plan: one job per audio file, keyed by a hash of everything that shapes the
 * result (prompt or text, settings, voice, model), and the report that remembers what was paid
 * for, so an unchanged file is never generated twice (docs/runbooks/sfx-elevenlabs.md section 4).
 */

/** The Sound Effects model (the v2 model is deprecated; capabilities page, 2026-12-06). */
export const SFX_MODEL = 'eleven_text_to_sound_v3';

/** How closely the result follows the prompt (API default 0.3). */
export const PROMPT_INFLUENCE = 0.5;

/** The API's shortest and longest `duration_seconds` (sound-generation reference). */
export const MIN_REQUEST_SECONDS = 0.5;
export const MAX_REQUEST_SECONDS = 30;

/**
 * Credits per second of a sound effect with a set duration, and per character of text to speech
 * with a v2 or v3 model. The docs (capabilities/sound-effects, read 2026-12-06) give 40 credits per
 * second, but every one of the 245 sound effects of the 2026-12-06 run reported exactly
 * `ceil(11 * requested seconds)` in its `character-cost` header (Creator plan), so the estimate
 * uses the measured 11. Text to speech: one credit per character on Multilingual v2 and v3 (help
 * center; the account counter moved about 0.53 per character). The account's own counter is
 * read before and after a run.
 */
export const SFX_CREDITS_PER_SECOND = 11;
export const TTS_CREDITS_PER_CHARACTER = 1;

export type JobKind = 'sfx' | 'voice';

/** The channel folder of a file: barks and spoken lines both play on the voice channel. */
export type AudioChannel = SfxChannel;

export interface AudioJob {
  readonly kind: JobKind;
  /** The inventory group (`voice` for spoken lines), for the estimate per group. */
  readonly group: SfxGroup | 'voice';
  /** The loudness category and the level the build normalizes the file to. */
  readonly category: SfxCategory;
  readonly level: LevelTarget;
  /** The game id: a sound slot id or a voice line id. */
  readonly id: string;
  /** The file name without extension (`splash-2`, `vo-mer-greeting`). */
  readonly file: string;
  readonly channel: AudioChannel;
  readonly loop: boolean;
  /** The length the game wants (sound effects only). */
  readonly targetSeconds: number | undefined;
  readonly hash: string;
  readonly estimatedCredits: number;
  readonly sound?: SoundRequest;
  readonly speech?: SpeechRequest & { readonly speaker: CharacterId; readonly voiceName: string };
}

export function shortHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
}

export function requestSeconds(seconds: number): number {
  return Math.min(MAX_REQUEST_SECONDS, Math.max(MIN_REQUEST_SECONDS, seconds));
}

export function sfxCredits(seconds: number): number {
  return Math.ceil(requestSeconds(seconds) * SFX_CREDITS_PER_SECOND);
}

export function ttsCredits(text: string): number {
  return Math.ceil(text.length * TTS_CREDITS_PER_CHARACTER);
}

/** The files of one inventory row: `<id>` alone, or `<id>-1` to `<id>-N`. */
export function variationFiles(id: string, variations: number): string[] {
  return variations <= 1
    ? [id]
    : Array.from({ length: variations }, (_, index) => `${id}-${index + 1}`);
}

export function sfxJobs(inventory: readonly SfxEntry[] = SFX_INVENTORY): AudioJob[] {
  return inventory.flatMap((entry) =>
    variationFiles(entry.id, entry.variations).map((file, index) => {
      const sound: SoundRequest = {
        text: fullPrompt(entry, index),
        durationSeconds: requestSeconds(entry.seconds),
        loop: entry.loop,
        promptInfluence: PROMPT_INFLUENCE,
        modelId: SFX_MODEL,
      };
      return {
        kind: 'sfx' as const,
        group: entry.group,
        category: entry.category,
        level: levelOf(entry),
        id: entry.id,
        file,
        channel: entry.channel,
        loop: entry.loop,
        targetSeconds: entry.seconds,
        // The variation index is part of the key: two variations of a slot are two paid files.
        hash: shortHash({ kind: 'sfx', sound, variation: index }),
        estimatedCredits: sfxCredits(entry.seconds),
        sound,
      };
    }),
  );
}

export function voiceJobs(): AudioJob[] {
  return VOICE_LINES.map((line) => {
    const voice = VOICE_CAST[line.speaker];
    const speech: SpeechRequest = {
      voiceId: voice.voiceId,
      text: line.text,
      modelId: TTS_MODEL,
      stability: voice.stability,
      similarityBoost: voice.similarityBoost,
      style: voice.style,
      speed: voice.speed,
      seed: voice.seed,
    };
    return {
      kind: 'voice' as const,
      group: 'voice' as const,
      category: 'voice' as const,
      level: CATEGORY_LEVEL.voice,
      id: line.id,
      file: line.id,
      channel: 'voice' as const,
      loop: false,
      targetSeconds: undefined,
      hash: shortHash({ kind: 'voice', speech }),
      estimatedCredits: ttsCredits(line.text),
      speech: { ...speech, speaker: line.speaker, voiceName: voice.voiceName },
    };
  });
}

/**
 * Keeps the jobs whose game id or file name is in `only` (all of them when it is empty), in the
 * order of `only`, so a priority list is generated first to last (variations stay in order).
 */
export function selectJobs(jobs: readonly AudioJob[], only: readonly string[]): AudioJob[] {
  if (only.length === 0) return [...jobs];
  const rank = new Map<string, number>();
  only.forEach((id, index) => {
    if (!rank.has(id)) rank.set(id, index);
  });
  const rankOf = (job: AudioJob) =>
    Math.min(rank.get(job.file) ?? Infinity, rank.get(job.id) ?? Infinity);
  return jobs
    .map((job, index) => ({ job, index, rank: rankOf(job) }))
    .filter((entry) => entry.rank !== Infinity)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.job);
}

/** Ids in `only` that match no job: a typo must not pass silently. */
export function unknownIds(jobs: readonly AudioJob[], only: readonly string[]): string[] {
  const known = new Set(jobs.flatMap((job) => [job.id, job.file]));
  return only.filter((id) => !known.has(id));
}

// The report.

export interface ReportEntry {
  readonly id: string;
  readonly kind: JobKind;
  readonly hash: string;
  /** The raw file below the repository root, forward slashes. */
  readonly raw: string;
  readonly generatedAt: string;
  readonly estimatedCredits: number;
  /** The credits a response header reported, when there was one. */
  readonly reportedCredits?: number;
  /** The prompt or the spoken text, for the record. */
  readonly input: string;
  readonly voice?: string;
  /** Hash of the processing inputs of the shipped file, once processed. */
  readonly processedHash?: string;
  /** Measurements of the shipped file. */
  readonly processed?: {
    readonly seconds: number;
    readonly truePeakDb: number;
    readonly integratedLufs: number | null;
    /** The level the file was normalized to (LUFS). */
    readonly targetLufs?: number;
    /** Loops: the crossfade at the loop point and the seam check of the encoded file. */
    readonly crossfadeSeconds?: number;
    readonly seam?: {
      readonly jump: number;
      readonly typicalStep: number;
      readonly levelDb: number;
      readonly typicalLevelDb?: number;
    };
  };
}

export interface AudioReport {
  readonly version: 1;
  /** One entry per file name. */
  readonly files: Record<string, ReportEntry>;
  /** Credits spent by real runs, measured on the account counter. */
  readonly creditsSpent: number;
}

export function emptyReport(): AudioReport {
  return { version: 1, files: {}, creditsSpent: 0 };
}

export function readReport(file: string): AudioReport {
  if (!existsSync(file)) return emptyReport();
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<AudioReport>;
  return {
    version: 1,
    files: parsed.files ?? {},
    creditsSpent: parsed.creditsSpent ?? 0,
  };
}

/** Writes the report atomically (a crash never leaves half a file). */
export function writeReport(file: string, report: AudioReport): void {
  const sorted: AudioReport = {
    ...report,
    files: Object.fromEntries(Object.entries(report.files).sort(([a], [b]) => a.localeCompare(b))),
  };
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(sorted, null, 2)}\n`);
  renameSync(temporary, file);
}

/**
 * Whether a job is already paid for: its report entry has the same hash and the raw file is
 * still there. `force` generates it again anyway.
 */
export function isGenerated(
  job: AudioJob,
  report: AudioReport,
  rawFile: string,
  force: boolean,
): boolean {
  if (force) return false;
  const entry = report.files[job.file];
  return entry?.hash === job.hash && existsSync(rawFile);
}

export interface Estimate {
  readonly toGenerate: number;
  readonly skipped: number;
  readonly credits: number;
  /** Files to generate and their credits, per inventory group, in first-seen order. */
  readonly byGroup: ReadonlyMap<string, { readonly files: number; readonly credits: number }>;
}

export function estimate(
  jobs: readonly AudioJob[],
  report: AudioReport,
  rawPath: (job: AudioJob) => string,
  force: boolean,
): Estimate {
  let toGenerate = 0;
  let skipped = 0;
  let credits = 0;
  const byGroup = new Map<string, { files: number; credits: number }>();
  for (const job of jobs) {
    if (isGenerated(job, report, rawPath(job), force)) {
      skipped += 1;
    } else {
      toGenerate += 1;
      credits += job.estimatedCredits;
      const group = byGroup.get(job.group) ?? { files: 0, credits: 0 };
      byGroup.set(job.group, {
        files: group.files + 1,
        credits: group.credits + job.estimatedCredits,
      });
    }
  }
  return { toGenerate, skipped, credits, byGroup };
}

/** The raw file of a job: `assets-src/audio/<sfx|ambience|voice>/<file>.mp3`. */
export function rawFileOf(rawRoot: string, job: AudioJob): string {
  return path.join(rawRoot, job.channel, `${job.file}.mp3`);
}

/** The shipped file of a job: `apps/web/public/assets/audio/<channel>/<file>.mp3`. */
export function outFileOf(outRoot: string, job: AudioJob): string {
  return path.join(outRoot, job.channel, `${job.file}.mp3`);
}

/** What the game reads about a sound slot (`slots` of `available-sounds.generated.json`). */
export interface SlotMetadata {
  readonly category: SfxCategory;
  readonly channel: SfxChannel;
  readonly loop: boolean;
  readonly variations: number;
  /** The integrated loudness the files were normalized to (LUFS). */
  readonly lufs: number;
  /** Engine sets: the vehicle, the layer, its nominal rpm (pitch reference), and its load. */
  readonly engine?: SfxEntry['engine'];
  /** Variations with their own prompt: label and nominal rpm per file, in file order. */
  readonly variants?: readonly { readonly label: string; readonly rpm?: number }[];
}

/** The metadata of every inventory row, by slot id, in inventory order. */
export function slotMetadata(
  inventory: readonly SfxEntry[] = SFX_INVENTORY,
): Record<string, SlotMetadata> {
  return Object.fromEntries(
    inventory.map((entry) => [
      entry.id,
      {
        category: entry.category,
        channel: entry.channel,
        loop: entry.loop,
        variations: entry.variations,
        lufs: levelOf(entry).lufs,
        ...(entry.engine === undefined ? {} : { engine: entry.engine }),
        ...(entry.variants === undefined
          ? {}
          : {
              variants: entry.variants.map((variant) => ({
                label: variant.label,
                ...(variant.rpm === undefined ? {} : { rpm: variant.rpm }),
              })),
            }),
      },
    ]),
  );
}
