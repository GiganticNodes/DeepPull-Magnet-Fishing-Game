import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { ElevenLabsClient, ElevenLabsError, redactSecret, type FetchLike } from './api.ts';
import {
  estimate,
  isGenerated,
  outFileOf,
  rawFileOf,
  readReport,
  selectJobs,
  sfxJobs,
  slotMetadata,
  unknownIds,
  voiceJobs,
  writeReport,
  type AudioJob,
  type AudioReport,
  type JobKind,
} from './manifest.ts';
import {
  CREDIT_MARGIN,
  KEY_LIMIT_HINT,
  creditStop,
  describePlan,
  planRefusal,
  readPlan,
} from './plan.ts';
import { processFile, processingHash, resolveTools, type Tools } from './process.ts';
import { VOICE_CAST } from './voice-cast.ts';
import { displayPath } from '../paths.ts';

export interface AudioOptions {
  readonly kinds: readonly JobKind[];
  readonly only: readonly string[];
  readonly force: boolean;
  readonly dryRun: boolean;
  /**
   * The most credits this run may spend (account counter and reported costs). The run stops,
   * resumable, before a file that would cross it.
   */
  readonly cap?: number;
  /** `assets-src/audio`. */
  readonly rawRoot: string;
  /** `apps/web/public/assets/audio`. */
  readonly outRoot: string;
  /** `tools/asset-pipeline/audio-report.json`. */
  readonly report: string;
  /** `apps/web/src/assets/available-sounds.generated.json`. */
  readonly available: string;
}

export interface RunContext {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly log: (line: string) => void;
  readonly fetch?: FetchLike;
  readonly sleep?: (ms: number) => Promise<void>;
}

export function jobsFor(kinds: readonly JobKind[]): AudioJob[] {
  return [
    ...(kinds.includes('sfx') ? sfxJobs() : []),
    ...(kinds.includes('voice') ? voiceJobs() : []),
  ];
}

export interface GenerateSummary {
  readonly generated: number;
  readonly skipped: number;
  readonly failed: readonly string[];
  readonly estimatedCredits: number;
  /** Credits the account counter moved by, when it could be read before and after. */
  readonly measuredCredits: number | undefined;
  readonly refused?: string;
  /** Set when the run stopped at the credit margin before the end of the list. */
  readonly stoppedForCredits?: string;
}

/** Paid files between two reads of the account counter (the estimate drifts in between). */
export const RESYNC_EVERY = 20;

/**
 * Generates the raw files that are missing or changed. Runs the plan check first and stops
 * before any paid request when the plan is not commercial or the batch exceeds the balance.
 */
export async function generateAudio(
  options: AudioOptions,
  context: RunContext,
): Promise<GenerateSummary> {
  const { log } = context;
  const all = jobsFor(options.kinds);
  const unknown = unknownIds(all, options.only);
  if (unknown.length > 0) throw new Error(`Unknown ids for --only: ${unknown.join(', ')}`);
  const jobs = selectJobs(all, options.only);
  let report = readReport(options.report);
  const rawPath = (job: AudioJob) => rawFileOf(options.rawRoot, job);
  const plan = estimate(jobs, report, rawPath, options.force);
  log(
    `${jobs.length} files: ${plan.toGenerate} to generate (about ${plan.credits} credits), ${plan.skipped} already generated`,
  );
  for (const [group, total] of plan.byGroup) {
    log(`  ${group}: ${total.files} files, about ${total.credits} credits`);
  }
  if (options.cap !== undefined) {
    log(
      `cap: ${options.cap} credits` +
        (plan.credits > options.cap ? ` (the batch is larger: the run stops at the cap)` : ''),
    );
  }
  if (options.dryRun) {
    for (const job of jobs) {
      if (!isGenerated(job, report, rawPath(job), options.force)) {
        log(`  would generate ${job.file} (${job.kind}, about ${job.estimatedCredits} credits)`);
      }
    }
    return {
      generated: 0,
      skipped: plan.skipped,
      failed: [],
      estimatedCredits: plan.credits,
      measuredCredits: undefined,
    };
  }
  if (plan.toGenerate === 0) {
    return {
      generated: 0,
      skipped: plan.skipped,
      failed: [],
      estimatedCredits: 0,
      measuredCredits: 0,
    };
  }

  const apiKey = context.env.ELEVENLABS_API_KEY ?? '';
  const client = new ElevenLabsClient({
    apiKey,
    log,
    ...(context.fetch === undefined ? {} : { fetch: context.fetch }),
    ...(context.sleep === undefined ? {} : { sleep: context.sleep }),
  });
  const before = readPlan(await client.subscription());
  log(describePlan(before));
  const refusal = planRefusal(before, plan.credits);
  if (refusal !== undefined) {
    log(`Stopped before generating anything: ${refusal}.`);
    return {
      generated: 0,
      skipped: plan.skipped,
      failed: [],
      estimatedCredits: plan.credits,
      measuredCredits: 0,
      refused: refusal,
    };
  }
  if (plan.credits + CREDIT_MARGIN > before.remaining) {
    log(
      `The batch (about ${plan.credits} credits) is larger than the balance: generating in order until ${CREDIT_MARGIN} credits remain.`,
    );
  }
  if (jobs.some((job) => job.kind === 'voice')) await checkVoices(client, log);

  let generated = 0;
  let spent = 0;
  // Credits spent toward the cap: reported costs, replaced by the account counter at each read.
  let capSpent = 0;
  let stoppedForCredits: string | undefined;
  // The balance as last read from the account, less the estimates of the files sent since.
  let remaining = before.remaining;
  let sinceRead = 0;
  const failed: string[] = [];
  for (const job of jobs) {
    const raw = rawPath(job);
    if (isGenerated(job, report, raw, options.force)) continue;
    if (sinceRead >= RESYNC_EVERY) {
      try {
        const now = readPlan(await client.subscription());
        remaining = now.remaining;
        capSpent = Math.max(capSpent, now.used - before.used);
        sinceRead = 0;
      } catch {
        // Keep the running estimate; the next read tries again.
      }
    }
    if (options.cap !== undefined && capSpent + job.estimatedCredits > options.cap) {
      stoppedForCredits = `the cap of ${options.cap} credits is reached (${capSpent} spent, ${job.file} needs about ${job.estimatedCredits})`;
      log(`Stopped before ${job.file}: ${stoppedForCredits}. Run again with a higher --cap.`);
      break;
    }
    if (creditStop(remaining, job.estimatedCredits)) {
      stoppedForCredits = `${remaining} credits remain and ${job.file} needs about ${job.estimatedCredits} (margin ${CREDIT_MARGIN})`;
      log(
        `Stopped before ${job.file}: ${stoppedForCredits}. Top up the plan, or ${KEY_LIMIT_HINT}.`,
      );
      break;
    }
    try {
      let result;
      if (job.sound !== undefined) result = await client.soundEffect(job.sound, job.file);
      else if (job.speech !== undefined) result = await client.speech(job.speech, job.file);
      else throw new Error(`${job.file} has no request`);
      mkdirSync(path.dirname(raw), { recursive: true });
      writeFileSync(raw, result.audio);
      spent += job.estimatedCredits;
      capSpent += result.reportedCost ?? job.estimatedCredits;
      report = {
        ...report,
        files: {
          ...report.files,
          [job.file]: {
            id: job.id,
            kind: job.kind,
            hash: job.hash,
            raw: displayPath(raw),
            generatedAt: new Date().toISOString(),
            estimatedCredits: job.estimatedCredits,
            ...(result.reportedCost === undefined ? {} : { reportedCredits: result.reportedCost }),
            input: job.sound?.text ?? job.speech?.text ?? '',
            ...(job.speech === undefined
              ? {}
              : { voice: `${job.speech.voiceName} (${job.speech.voiceId})` }),
          },
        },
      };
      writeReport(options.report, report);
      generated += 1;
      remaining -= job.estimatedCredits;
      sinceRead += 1;
      log(
        `generated ${job.file} (about ${job.estimatedCredits} credits, ${spent} so far of ${plan.credits}, about ${remaining} left)`,
      );
    } catch (error) {
      const message = redactSecret(error instanceof Error ? error.message : String(error), apiKey);
      if (error instanceof ElevenLabsError && error.fatal) {
        const quota = /quota|insufficient|credit|limit/i.test(message);
        log(
          `Stopped: ${message}${quota ? `. If the account still has credits, ${KEY_LIMIT_HINT}.` : ''}`,
        );
        failed.push(job.file);
        break;
      }
      log(`failed ${job.file}: ${message}`);
      failed.push(job.file);
    }
  }

  let measured: number | undefined;
  try {
    const after = readPlan(await client.subscription());
    measured = Math.max(0, after.used - before.used);
    log(
      `account counter: ${before.used} -> ${after.used} (${measured} credits), ${after.remaining} remaining`,
    );
  } catch {
    measured = undefined;
  }
  writeReport(options.report, {
    ...report,
    creditsSpent: report.creditsSpent + (measured ?? spent),
  });
  return {
    generated,
    skipped: plan.skipped,
    failed,
    estimatedCredits: spent,
    measuredCredits: measured,
    ...(stoppedForCredits === undefined ? {} : { stoppedForCredits }),
  };
}

/** Every cast voice must be a premade voice of the account: never a cloned one. */
async function checkVoices(client: ElevenLabsClient, log: (line: string) => void): Promise<void> {
  const voices = new Map((await client.voices()).map((voice) => [voice.voice_id, voice]));
  for (const [character, cast] of Object.entries(VOICE_CAST)) {
    const voice = voices.get(cast.voiceId);
    if (voice === undefined) {
      throw new ElevenLabsError(
        `The voice of ${character} (${cast.voiceName}) is not on the account`,
        0,
        true,
      );
    }
    if (voice.category !== 'premade') {
      throw new ElevenLabsError(
        `The voice of ${character} is a ${voice.category ?? 'unknown'} voice; only premade voices are used`,
        0,
        true,
      );
    }
  }
  log('voices: every cast voice is a premade voice of the account');
}

export interface BuildSummary {
  readonly processed: number;
  readonly upToDate: number;
  readonly missing: readonly string[];
  readonly failed: readonly string[];
  readonly availableSounds: readonly string[];
  readonly availableVoice: readonly string[];
}

function fileHash(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16);
}

/**
 * Processes every raw file into the shipped file and writes the list of complete ids the game
 * reads (`available-sounds.generated.json`): a sound slot is listed only when every variation is
 * there.
 */
export function buildAudio(
  options: AudioOptions,
  context: RunContext,
  tools: Tools = resolveTools(context.env),
): BuildSummary {
  const { log } = context;
  const all = jobsFor(options.kinds);
  const unknown = unknownIds(all, options.only);
  if (unknown.length > 0) throw new Error(`Unknown ids for --only: ${unknown.join(', ')}`);
  const jobs = selectJobs(all, options.only);
  let report: AudioReport = readReport(options.report);
  let processed = 0;
  let upToDate = 0;
  const missing: string[] = [];
  const failed: string[] = [];
  for (const job of jobs) {
    const raw = rawFileOf(options.rawRoot, job);
    const out = outFileOf(options.outRoot, job);
    const entry = report.files[job.file];
    if (!existsSync(raw) || entry === undefined) {
      missing.push(job.file);
      continue;
    }
    const key = processingHash(job, fileHash(raw));
    if (!options.force && entry.processedHash === key && existsSync(out)) {
      upToDate += 1;
      continue;
    }
    if (options.dryRun) {
      log(`  would process ${job.file}`);
      continue;
    }
    try {
      const result = processFile(tools, job, raw, out);
      report = {
        ...report,
        files: { ...report.files, [job.file]: { ...entry, processedHash: key, processed: result } },
      };
      writeReport(options.report, report);
      processed += 1;
      log(
        `processed ${job.file}: ${result.seconds.toFixed(2)} s, peak ${result.truePeakDb.toFixed(1)} dBTP` +
          (result.integratedLufs === null ? '' : `, ${result.integratedLufs.toFixed(1)} LUFS`),
      );
    } catch (error) {
      failed.push(job.file);
      log(`failed ${job.file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // Availability is computed over every job of the inventory, not only the selected ones.
  const everyJob = jobsFor(['sfx', 'voice']);
  const present = (job: AudioJob) => existsSync(outFileOf(options.outRoot, job));
  const complete = (kind: JobKind) => {
    const byId = new Map<string, AudioJob[]>();
    for (const job of everyJob.filter((candidate) => candidate.kind === kind)) {
      byId.set(job.id, [...(byId.get(job.id) ?? []), job]);
    }
    return [...byId.entries()]
      .filter(([, files]) => files.every(present))
      .map(([id]) => id)
      .sort();
  };
  const availableSounds = complete('sfx');
  const availableVoice = complete('voice');
  if (!options.dryRun) {
    const text = `${JSON.stringify(
      { sounds: availableSounds, voice: availableVoice, slots: slotMetadata() },
      null,
      2,
    )}\n`;
    const current = existsSync(options.available) ? readFileSync(options.available, 'utf8') : '';
    if (current !== text) writeFileSync(options.available, text);
  }
  return { processed, upToDate, missing, failed, availableSounds, availableVoice };
}
