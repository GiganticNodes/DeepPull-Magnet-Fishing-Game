import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { VOICE_LINES } from '@deeppull/game-data';
import { describe, expect, it, vi } from 'vitest';

import {
  ElevenLabsClient,
  ElevenLabsError,
  backoffDelay,
  redactSecret,
  type FetchLike,
} from '../src/elevenlabs/api.ts';
import { parseAudioCommand } from '../src/elevenlabs/cli.ts';
import {
  SFX_CREDITS_PER_SECOND,
  estimate,
  emptyReport,
  rawFileOf,
  readReport,
  requestSeconds,
  selectJobs,
  sfxJobs,
  shortHash,
  unknownIds,
  variationFiles,
  voiceJobs,
  type AudioJob,
} from '../src/elevenlabs/manifest.ts';
import { commercialTier, planRefusal, readPlan } from '../src/elevenlabs/plan.ts';
import {
  MAX_TRUE_PEAK_DB,
  gainFilter,
  parseLoudnorm,
  processFile,
  resolveTools,
  sampleRateOf,
  trimFilter,
} from '../src/elevenlabs/process.ts';
import { generateAudio, type AudioOptions } from '../src/elevenlabs/run.ts';
import {
  SFX_INVENTORY,
  STYLE_SUFFIX,
  fullPrompt,
  type SfxEntry,
} from '../src/elevenlabs/sfx-inventory.ts';
import { VOICE_CAST } from '../src/elevenlabs/voice-cast.ts';
import { loadPipelineEnv } from '../src/env.ts';
import { REPO_ROOT } from '../src/paths.ts';

const FAKE_KEY = 'sk_test_0123456789abcdef';

function entryOf(id: string): SfxEntry {
  const entry = SFX_INVENTORY.find((candidate) => candidate.id === id);
  if (entry === undefined) throw new Error(`No inventory row ${id}`);
  return entry;
}

function firstJob(id: string): AudioJob {
  const [job] = sfxJobs([entryOf(id)]);
  if (job === undefined) throw new Error(`No job for ${id}`);
  return job;
}

describe('the sound inventory', () => {
  it('holds the 142 rows of the runbook with unique ids (245 files)', () => {
    expect(SFX_INVENTORY).toHaveLength(142);
    expect(new Set(SFX_INVENTORY.map((entry) => entry.id)).size).toBe(142);
    expect(sfxJobs()).toHaveLength(245);
  });

  it('ends every prompt with the style suffix of its kind', () => {
    for (const entry of SFX_INVENTORY) {
      expect(fullPrompt(entry).endsWith(STYLE_SUFFIX[entry.style])).toBe(true);
    }
    const bark = SFX_INVENTORY.find((entry) => entry.id === 'bark-kid');
    expect(bark?.style).toBe('vocal');
    expect(fullPrompt(entryOf('bark-kid'))).not.toContain('no speech');
    expect(SFX_INVENTORY.find((entry) => entry.id === 'jingle-epic')?.style).toBe('musical');
    expect(SFX_INVENTORY.find((entry) => entry.id === 'vehicle-impact')?.style).toBe('effect');
  });

  it('matches every sound slot the game already declares (variations and loop)', () => {
    const manifest = readFileSync(path.join(REPO_ROOT, 'apps/web/src/assets/manifest.ts'), 'utf8');
    const block = manifest.slice(
      manifest.indexOf('const NAMED_SOUNDS = {'),
      manifest.indexOf('} as const satisfies Record<', manifest.indexOf('const NAMED_SOUNDS')),
    );
    const slots = [...block.matchAll(/^\s+'?([a-z0-9-]+)'?: \{([^}]*)\}/gm)].map((match) => ({
      id: match[1] ?? '',
      loop: (match[2] ?? '').includes('loop: true'),
      variations: Number(/variations: (\d+)/.exec(match[2] ?? '')?.[1] ?? 1),
    }));
    expect(slots.length).toBeGreaterThan(80);
    const byId = new Map(SFX_INVENTORY.map((entry) => [entry.id, entry]));
    for (const slot of slots.filter((candidate) => !candidate.id.startsWith('music-'))) {
      const entry = byId.get(slot.id);
      expect(entry, slot.id).toBeDefined();
      expect(entry?.loop, slot.id).toBe(slot.loop);
      expect(entry?.variations, slot.id).toBe(slot.variations);
    }
  });
});

describe('the voice cast', () => {
  it('gives every speaking character a voice and every line a job', () => {
    const jobs = voiceJobs();
    expect(jobs).toHaveLength(VOICE_LINES.length);
    for (const job of jobs)
      expect(job.speech?.voiceId).toBe(VOICE_CAST[job.speech?.speaker ?? 'kid'].voiceId);
    expect(new Set(Object.values(VOICE_CAST).map((voice) => voice.voiceId)).size).toBe(7);
  });
});

describe('job keys', () => {
  it('names variation files and clamps request lengths to the API range', () => {
    expect(variationFiles('splash', 1)).toEqual(['splash']);
    expect(variationFiles('splash', 3)).toEqual(['splash-1', 'splash-2', 'splash-3']);
    expect(requestSeconds(0.15)).toBe(0.5);
    expect(requestSeconds(45)).toBe(30);
  });

  it('keeps a hash stable and changes it with the prompt, the variation, or the voice', () => {
    const entry = entryOf('bark-merchant');
    const [first, second] = sfxJobs([entry]);
    expect(sfxJobs([entry])[0]?.hash).toBe(first?.hash);
    expect(second?.hash).not.toBe(first?.hash);
    expect(sfxJobs([{ ...entry, prompt: `${entry.prompt} louder` }])[0]?.hash).not.toBe(
      first?.hash,
    );
    expect(shortHash({ a: 1 })).toBe(shortHash({ a: 1 }));
    expect(shortHash({ a: 1 })).toHaveLength(16);
  });

  it('selects by id or file and reports unknown ids', () => {
    const jobs = sfxJobs();
    expect(selectJobs(jobs, ['splash']).map((job) => job.file)).toEqual([
      'splash-1',
      'splash-2',
      'splash-3',
      'splash-4',
    ]);
    expect(selectJobs(jobs, ['splash-2'])).toHaveLength(1);
    expect(unknownIds(jobs, ['splash', 'nope'])).toEqual(['nope']);
  });
});

describe('the dry-run estimate', () => {
  it('prices sound effects by requested seconds and voice by characters', () => {
    const sfx = estimate(sfxJobs(), emptyReport(), () => 'missing', false);
    const expected = SFX_INVENTORY.reduce(
      (sum, entry) =>
        sum + Math.ceil(requestSeconds(entry.seconds) * SFX_CREDITS_PER_SECOND) * entry.variations,
      0,
    );
    expect(sfx).toEqual({ toGenerate: 245, skipped: 0, credits: expected });
    const voice = estimate(voiceJobs(), emptyReport(), () => 'missing', false);
    expect(voice.credits).toBe(VOICE_LINES.reduce((sum, line) => sum + line.text.length, 0));
  });

  it('skips files already paid for with the same hash, unless forced', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'deeppull-audio-'));
    const job = firstJob('horn');
    const raw = rawFileOf(dir, job);
    const report = {
      ...emptyReport(),
      files: {
        horn: {
          id: 'horn',
          kind: 'sfx' as const,
          hash: job.hash,
          raw: 'x',
          generatedAt: '2026-12-06T00:00:00Z',
          estimatedCredits: 32,
          input: '',
        },
      },
    };
    expect(estimate([job], report, () => raw, false).skipped).toBe(0); // no raw file yet
    writeFileSync(path.join(dir, 'raw.mp3'), 'x');
    expect(estimate([job], report, () => path.join(dir, 'raw.mp3'), false)).toEqual({
      toGenerate: 0,
      skipped: 1,
      credits: 0,
    });
    expect(estimate([job], report, () => path.join(dir, 'raw.mp3'), true).toGenerate).toBe(1);
    const changed = { ...report, files: { horn: { ...report.files.horn, hash: 'other' } } };
    expect(estimate([job], changed, () => path.join(dir, 'raw.mp3'), false).toGenerate).toBe(1);
  });
});

describe('the plan check', () => {
  const subscription = (tier: string, used: number, limit: number) => ({
    tier,
    status: 'active',
    character_count: used,
    character_limit: limit,
  });

  it('treats free and pay as you go on the free tier as not commercial', () => {
    expect(commercialTier('free')).toBe(false);
    expect(commercialTier('payg')).toBe(false);
    expect(commercialTier('starter')).toBe(true);
    expect(commercialTier('creator')).toBe(true);
    expect(planRefusal(readPlan(subscription('payg', 0, 10_000)), 100)).toMatch(/commercial/);
  });

  it('refuses a batch above the remaining balance', () => {
    const plan = readPlan(subscription('creator', 100_000, 121_000));
    expect(plan.remaining).toBe(21_000);
    expect(planRefusal(plan, 25_000)).toMatch(/25000 credits but 21000 remain/);
    expect(planRefusal(plan, 20_000)).toBeUndefined();
  });
});

describe('the API client', () => {
  it('redacts the key from any text', () => {
    expect(redactSecret(`bad key ${FAKE_KEY} here`, FAKE_KEY)).toBe('bad key [redacted] here');
    expect(redactSecret('nothing', undefined)).toBe('nothing');
  });

  it('retries 429 and 5xx with backoff, then succeeds', async () => {
    const statuses = [429, 503, 200];
    const fetch = vi.fn<FetchLike>(() => {
      const status = statuses.shift() ?? 200;
      return Promise.resolve(
        status === 200
          ? new Response(
              JSON.stringify({
                tier: 'creator',
                status: 'active',
                character_count: 0,
                character_limit: 1,
              }),
            )
          : new Response('busy', { status }),
      );
    });
    const sleep = vi.fn(() => Promise.resolve());
    const client = new ElevenLabsClient({ apiKey: FAKE_KEY, fetch, sleep });
    expect((await client.subscription()).tier).toBe('creator');
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(backoffDelay(1, { attempts: 5, baseDelayMs: 1000, maxDelayMs: 5000 })).toBe(1000);
    expect(backoffDelay(4, { attempts: 5, baseDelayMs: 1000, maxDelayMs: 5000 })).toBe(5000);
    expect(backoffDelay(1, { attempts: 5, baseDelayMs: 1000, maxDelayMs: 60_000 }, '7')).toBe(7000);
  });

  it('stops on 401 without retrying and never shows the key', async () => {
    const fetch = vi.fn<FetchLike>((_url, init) => {
      const headers = init?.headers as Record<string, string>;
      return Promise.resolve(
        new Response(`invalid api key ${headers['xi-api-key']}`, { status: 401 }),
      );
    });
    const client = new ElevenLabsClient({
      apiKey: FAKE_KEY,
      fetch,
      sleep: () => Promise.resolve(),
    });
    const error = await client.subscription().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ElevenLabsError);
    expect((error as ElevenLabsError).fatal).toBe(true);
    expect((error as Error).message).not.toContain(FAKE_KEY);
    expect((error as Error).message).toContain('[redacted]');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

function options(dir: string, only: string[]): AudioOptions {
  return {
    kinds: ['sfx', 'voice'],
    only,
    force: false,
    dryRun: false,
    rawRoot: path.join(dir, 'raw'),
    outRoot: path.join(dir, 'out'),
    report: path.join(dir, 'audio-report.json'),
    available: path.join(dir, 'available.json'),
  };
}

function fakeApi(tier: string, limit: number) {
  let used = 0;
  const calls: string[] = [];
  const respond = (url: string): Response => {
    calls.push(url.replace(/\?.*$/, ''));
    if (url.endsWith('/v1/user/subscription')) {
      return new Response(
        JSON.stringify({ tier, status: 'active', character_count: used, character_limit: limit }),
      );
    }
    if (url.includes('/v2/voices')) {
      return new Response(
        JSON.stringify({
          voices: Object.values(VOICE_CAST).map((voice) => ({
            voice_id: voice.voiceId,
            name: voice.voiceName,
            category: 'premade',
          })),
          has_more: false,
        }),
      );
    }
    used += 40;
    return new Response(new Uint8Array(1024).fill(7), {
      headers: { 'content-type': 'audio/mpeg' },
    });
  };
  const fetch: FetchLike = (url) => Promise.resolve(respond(url));
  return { fetch, calls };
}

describe('generateAudio', () => {
  it('generates once, records the hash, and skips the file on the next run', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'deeppull-gen-'));
    const api = fakeApi('creator', 121_000);
    const log = vi.fn();
    const env = { ELEVENLABS_API_KEY: FAKE_KEY };
    const first = await generateAudio(options(dir, ['horn', 'vo-kid-claim']), {
      env,
      log,
      fetch: api.fetch,
    });
    expect(first.generated).toBe(2);
    expect(first.failed).toEqual([]);
    expect(existsSync(path.join(dir, 'raw', 'sfx', 'horn.mp3'))).toBe(true);
    expect(existsSync(path.join(dir, 'raw', 'voice', 'vo-kid-claim.mp3'))).toBe(true);
    const report = readReport(path.join(dir, 'audio-report.json'));
    expect(Object.keys(report.files).sort()).toEqual(['horn', 'vo-kid-claim']);
    expect(report.creditsSpent).toBe(80);
    const paid = api.calls.filter(
      (url) => url.includes('sound-generation') || url.includes('text-to-speech'),
    );
    expect(paid).toHaveLength(2);

    const second = await generateAudio(options(dir, ['horn', 'vo-kid-claim']), {
      env,
      log,
      fetch: api.fetch,
    });
    expect(second).toMatchObject({ generated: 0, skipped: 2 });
    expect(
      api.calls.filter((url) => url.includes('sound-generation') || url.includes('text-to-speech')),
    ).toHaveLength(2);
    const logged = log.mock.calls.map((call) => String(call[0])).join('\n');
    expect(logged).not.toContain(FAKE_KEY);
    expect(readFileSync(path.join(dir, 'audio-report.json'), 'utf8')).not.toContain(FAKE_KEY);
  });

  it('stops before any paid request on a plan without commercial use', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'deeppull-gen-'));
    const api = fakeApi('payg', 10_000);
    const summary = await generateAudio(options(dir, ['horn']), {
      env: { ELEVENLABS_API_KEY: FAKE_KEY },
      log: () => undefined,
      fetch: api.fetch,
    });
    expect(summary.refused).toMatch(/commercial/);
    expect(api.calls.every((url) => url.endsWith('/v1/user/subscription'))).toBe(true);
    expect(existsSync(path.join(dir, 'raw'))).toBe(false);
  });

  it('calls nothing in a dry run', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'deeppull-gen-'));
    const api = fakeApi('creator', 121_000);
    const summary = await generateAudio(
      { ...options(dir, []), dryRun: true },
      { env: {}, log: () => undefined, fetch: api.fetch },
    );
    expect(summary.generated).toBe(0);
    expect(summary.estimatedCredits).toBeGreaterThan(20_000);
    expect(api.calls).toEqual([]);
  });
});

describe('the audio command line', () => {
  it('parses the commands and options', () => {
    const command = parseAudioCommand(['sfx', '--', '--only', 'horn, splash', '--dry-run']);
    expect(command.kind).toBe('generate');
    if (command.kind === 'generate') {
      expect(command.options.only).toEqual(['horn', 'splash']);
      expect(command.options.dryRun).toBe(true);
      expect(command.options.kinds).toEqual(['sfx']);
    }
    expect(parseAudioCommand(['plan']).kind).toBe('plan');
    expect(parseAudioCommand(['build', '--force']).kind).toBe('build');
    expect(parseAudioCommand(['nope']).kind).toBe('error');
  });
});

describe('processing', () => {
  it('parses a loudnorm measurement and picks the gain stage', () => {
    const measure = parseLoudnorm(
      'noise\n{\n"input_i" : "-24.10",\n"input_tp" : "-6.20",\n"input_lra" : "3.10",\n"input_thresh" : "-34.5"\n}\n',
    );
    expect(measure).toEqual({
      integratedLufs: -24.1,
      truePeakDb: -6.2,
      lra: 3.1,
      threshold: -34.5,
    });
    expect(gainFilter('sfx', measure)).toBe('volume=4.70dB');
    expect(gainFilter('voice', measure)).toMatch(/^loudnorm=I=-16:TP=-1.5:.*linear=true$/);
    expect(gainFilter('voice', { ...measure, integratedLufs: -Infinity })).toBe('volume=4.70dB');
  });

  it('trims one-shots and leaves loops whole', () => {
    const loop = firstJob('bubbles');
    const tick = firstJob('ui-hover');
    expect(trimFilter(loop)).toEqual([]);
    expect(trimFilter(tick).join(',')).toContain('atrim=end=0.225');
  });

  const env: Record<string, string | undefined> = {};
  loadPipelineEnv(env);
  const tools = resolveTools(env);
  const hasFfmpeg = spawnSync(tools.ffmpeg, ['-version']).status === 0;

  it.skipIf(!hasFfmpeg)(
    'encodes a raw file to 44.1 kHz MP3 with true peaks at or below -1 dBTP',
    () => {
      const dir = mkdtempSync(path.join(tmpdir(), 'deeppull-ffmpeg-'));
      const raw = path.join(dir, 'raw.wav');
      // Half a second of silence, then a loud 0.6 s tone at 48 kHz: trimmed, resampled, limited.
      const made = spawnSync(tools.ffmpeg, [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'aevalsrc=if(gt(t\\,0.5)\\,0.99*sin(2*PI*440*t)\\,0):s=48000:d=1.1',
        raw,
      ]);
      expect(made.status).toBe(0);
      const job = firstJob('horn');
      const out = path.join(dir, 'horn.mp3');
      const result = processFile(tools, job, raw, out);
      expect(result.truePeakDb).toBeLessThanOrEqual(MAX_TRUE_PEAK_DB);
      expect(result.seconds).toBeGreaterThan(0.5);
      expect(result.seconds).toBeLessThan(0.75);
      expect(sampleRateOf(tools, out)).toBe(44_100);
    },
  );
});
