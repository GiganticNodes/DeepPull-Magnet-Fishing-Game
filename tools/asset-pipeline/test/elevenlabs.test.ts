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
  type Subscription,
} from '../src/elevenlabs/api.ts';
import { parseAudioCommand } from '../src/elevenlabs/cli.ts';
import {
  SFX_CREDITS_PER_SECOND,
  slotMetadata,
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
import {
  CREDIT_MARGIN,
  commercialTier,
  creditStop,
  describePlan,
  planRefusal,
  readPlan,
} from '../src/elevenlabs/plan.ts';
import {
  MAX_TRUE_PEAK_DB,
  MEASURE_PAD,
  calmestBoundary,
  crossfadeLoop,
  rotateLoop,
  decodePcm,
  gainFilter,
  linearGainDb,
  loopCrossfadeSeconds,
  measureFilter,
  parseLoudnorm,
  processFile,
  processingHash,
  resolveTools,
  seamCheck,
  VOICE_COMPRESSOR,
  sampleRateOf,
  shapeFilter,
  trimFilter,
} from '../src/elevenlabs/process.ts';
import { generateAudio, type AudioOptions } from '../src/elevenlabs/run.ts';
import {
  CATEGORY_LEVEL,
  HYPED_WORDS,
  LEGACY_STYLE_SUFFIX,
  RETIRED_SFX_IDS,
  SFX_INVENTORY,
  STYLE_SUFFIX,
  fullPrompt,
  levelOf,
  promptOf,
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
  it('holds the 277 rows of the runbook with unique ids (505 files)', () => {
    expect(SFX_INVENTORY).toHaveLength(277);
    expect(new Set(SFX_INVENTORY.map((entry) => entry.id)).size).toBe(277);
    expect(sfxJobs()).toHaveLength(505);
  });

  it('never gives a retired id to a row again', () => {
    expect(RETIRED_SFX_IDS.has('throw-charge')).toBe(true);
    for (const entry of SFX_INVENTORY) expect(RETIRED_SFX_IDS.has(entry.id), entry.id).toBe(false);
  });

  it('ends every prompt with the style suffix of its kind (the old one only on kept rows)', () => {
    for (const entry of SFX_INVENTORY) {
      const suffix = (entry.legacySuffix === true ? LEGACY_STYLE_SUFFIX : STYLE_SUFFIX)[
        entry.style
      ];
      expect(fullPrompt(entry).endsWith(suffix), entry.id).toBe(true);
    }
    expect(STYLE_SUFFIX.effect).toContain('natural listening distance');
    expect(STYLE_SUFFIX.effect).not.toContain('close-miked');
    const bark = SFX_INVENTORY.find((entry) => entry.id === 'bark-kid');
    expect(bark?.style).toBe('vocal');
    expect(fullPrompt(entryOf('bark-kid'))).not.toContain('no speech');
    expect(SFX_INVENTORY.find((entry) => entry.id === 'jingle-epic')?.style).toBe('musical');
    expect(SFX_INVENTORY.find((entry) => entry.id === 'vehicle-impact')?.style).toBe('effect');
  });

  it('asks for natural results: no hyped words in any new or regenerated prompt', () => {
    for (const entry of SFX_INVENTORY.filter((row) => row.legacySuffix !== true)) {
      for (let index = 0; index < entry.variations; index += 1) {
        expect(
          HYPED_WORDS.test(promptOf(entry, index)),
          `${entry.id}: ${promptOf(entry, index)}`,
        ).toBe(false);
      }
    }
    // The six catch jingles stay short, warm, acoustic, and gentle.
    for (const id of ['junk', 'common', 'uncommon', 'rare', 'epic', 'legendary']) {
      const jingle = entryOf(`jingle-${id}`);
      expect(jingle.style).toBe('musical');
      expect(jingle.category).toBe('jingle');
      expect(jingle.seconds).toBeLessThanOrEqual(3);
      expect(HYPED_WORDS.test(jingle.prompt), jingle.id).toBe(false);
    }
  });

  it('holds every new id of the audio v2 brief with its loop flag and variations', () => {
    const loops = [
      ...['car', 'pickup', 'heavy-truck', 'crane'].flatMap((vehicle) =>
        ['idle', 'low', 'mid', 'high', 'offload'].map((layer) => `engine-${vehicle}-${layer}`),
      ),
      ...['asphalt', 'gravel', 'grass', 'mud'].map((surface) => `tire-roll-${surface}`),
      'traffic-engine-loop',
      'traffic-idle',
      'distant-traffic',
      'scrape-loop-metal',
      'scrape-loop-wood',
      'drip-loop',
      'crickets-night',
      'frogs-pond',
      'rain-on-roof',
      'rain-on-water',
      'rain-on-leaves',
      'river-flow',
      'water-lap-shore',
      'leaves-wind',
      'insects-day',
      'crowd-murmur',
      'market-clatter',
      'wind-speed',
      'transmission-whine',
    ];
    const oneShots = {
      'engine-rev-up': 2,
      'engine-decel-pops': 3,
      'suspension-bump': 3,
      'suspension-land': 2,
      'bottom-out': 2,
      'gravel-spray': 2,
      'mud-squelch': 2,
      'puddle-splash': 3,
      'brake-squeal-low': 2,
      'headlight-switch': 1,
      wiper: 2,
      'engine-cooling-tick': 1,
      'seatbelt-and-key': 2,
      'traffic-pass-fast': 3,
      'traffic-brake': 2,
      'traffic-horn-short': 2,
      'traffic-horn-angry': 2,
      'traffic-door': 2,
      'impact-metal-light': 3,
      'impact-metal-heavy': 3,
      'impact-wood': 3,
      'impact-glass': 3,
      'impact-stone': 3,
      'impact-bush': 3,
      'impact-tree': 3,
      'debris-tinkle': 2,
      'hubcap-roll': 2,
      'footstep-run-asphalt': 4,
      'footstep-run-gravel': 4,
      'footstep-run-grass': 4,
      'footstep-run-wood': 4,
      'jump-grunt': 3,
      'land-soft': 3,
      'land-hard': 3,
      'footstep-shallow-water': 4,
      'clothing-rustle': 3,
      'breath-tired': 2,
      'line-whizz': 3,
      'splash-small': 3,
      'splash-medium': 3,
      'splash-large': 3,
      'underwater-thunk': 3,
      'item-rattle-in-hand': 3,
      'jetty-creak': 3,
      'thunder-distant': 3,
      'thunder-close': 2,
      'owl-night': 2,
      'rooster-morning': 2,
      'distant-dog': 3,
      'shop-door-bell': 2,
      'wind-chime': 2,
    };
    const otherLoops = [
      'reverse-beep',
      'cargo-rattle',
      'roof-rack-rattle',
      'cable-creak-strain',
      'lamp-buzz',
      'flag-flap',
    ];
    for (const id of [...loops, ...otherLoops]) {
      const entry = entryOf(id);
      expect(entry.loop, id).toBe(true);
      expect(entry.legacySuffix, id).toBeUndefined();
    }
    for (const [id, variations] of Object.entries(oneShots)) {
      const entry = entryOf(id);
      expect(entry.loop, id).toBe(false);
      expect(entry.variations, id).toBe(variations);
    }
    // 100 new ids in all (section B of the brief).
    expect(loops.length + otherLoops.length + Object.keys(oneShots).length).toBe(100);
    // The traffic loop has one prompt per kind of vehicle, each with its pitch reference.
    const traffic = entryOf('traffic-engine-loop');
    expect(traffic.variants).toHaveLength(traffic.variations);
    expect(traffic.variants?.every((variant) => (variant.rpm ?? 0) > 0)).toBe(true);
    const files = sfxJobs([traffic]);
    expect(new Set(files.map((job) => job.sound?.text)).size).toBe(4);
  });

  it('gives each vehicle one engine set whose layers carry their nominal rpm', () => {
    for (const vehicle of ['car', 'pickup', 'heavy-truck', 'crane'] as const) {
      const layers = SFX_INVENTORY.filter((entry) => entry.engine?.vehicle === vehicle);
      expect(layers.map((entry) => entry.engine?.layer)).toEqual([
        'idle',
        'low',
        'mid',
        'high',
        'offload',
      ]);
      const rpm = (layer: string) =>
        layers.find((entry) => entry.engine?.layer === layer)?.engine?.rpm ?? 0;
      expect(rpm('idle')).toBeLessThan(rpm('low'));
      expect(rpm('low')).toBeLessThan(rpm('mid'));
      expect(rpm('mid')).toBeLessThan(rpm('high'));
      expect(rpm('offload')).toBeGreaterThan(rpm('idle'));
      for (const entry of layers) {
        expect(entry.loop).toBe(true);
        expect(entry.category).toBe('engine');
        // The prompt names the rpm the layer is pitched from.
        expect(entry.prompt).toContain(`${entry.engine?.rpm ?? 0} rpm`);
      }
    }
  });

  it('sets a loudness target per category, impacts with a lower peak ceiling', () => {
    expect(CATEGORY_LEVEL).toEqual({
      foley: { lufs: -32, truePeakDb: -1 },
      ui: { lufs: -30, truePeakDb: -1 },
      ambience: { lufs: -30, truePeakDb: -1 },
      nature: { lufs: -28, truePeakDb: -1 },
      machine: { lufs: -28, truePeakDb: -1 },
      'tire-wind': { lufs: -26, truePeakDb: -1 },
      engine: { lufs: -24, truePeakDb: -1 },
      effect: { lufs: -26, truePeakDb: -1 },
      jingle: { lufs: -22, truePeakDb: -1 },
      impact: { lufs: -20, truePeakDb: -3 },
      voice: { lufs: -18, truePeakDb: -1 },
    });
    for (const entry of SFX_INVENTORY) {
      expect(Object.keys(CATEGORY_LEVEL), entry.id).toContain(entry.category);
      const level = levelOf(entry);
      expect(level.lufs).toBeGreaterThanOrEqual(-40);
      expect(level.lufs).toBeLessThanOrEqual(-18);
    }
    expect(levelOf(entryOf('footstep-gravel')).lufs).toBe(-32);
    expect(levelOf(entryOf('impact-bush'))).toEqual({ lufs: -28, truePeakDb: -3 });
    expect(entryOf('bark-kid').category).toBe('voice');
    for (const job of voiceJobs()) expect(job.level).toEqual(CATEGORY_LEVEL.voice);
    expect(firstJob('impact-stone').level).toEqual({ lufs: -20, truePeakDb: -3 });
  });

  it('exports the metadata of every row for the game', () => {
    const slots = slotMetadata();
    expect(Object.keys(slots)).toHaveLength(SFX_INVENTORY.length);
    expect(slots['engine-pickup-mid']).toEqual({
      category: 'engine',
      channel: 'sfx',
      loop: true,
      variations: 1,
      lufs: -24,
      engine: { vehicle: 'pickup', layer: 'mid', rpm: 2900, load: 'on' },
    });
    expect(slots['traffic-engine-loop']?.variants?.map((variant) => variant.label)).toEqual([
      'small car',
      'family car',
      'van',
      'light truck',
    ]);
    expect(slots['footstep-run-wood']).toMatchObject({ category: 'foley', variations: 4 });
  });

  it('keeps the paid hash of every kept row', () => {
    const report = readReport(path.join(REPO_ROOT, 'tools/asset-pipeline/audio-report.json'));
    if (Object.keys(report.files).length === 0) return; // a fresh clone has no report
    const kept = SFX_INVENTORY.filter((entry) => entry.legacySuffix === true);
    expect(kept.length).toBeGreaterThan(100);
    for (const job of sfxJobs(kept)) {
      const entry = report.files[job.file];
      if (entry !== undefined) expect(entry.hash, job.file).toBe(job.hash);
    }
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
    expect(sfx).toMatchObject({ toGenerate: 505, skipped: 0, credits: expected });
    expect([...sfx.byGroup.values()].reduce((sum, group) => sum + group.credits, 0)).toBe(expected);
    expect(sfx.byGroup.get('engine')?.files).toBe(24);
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
    expect(estimate([job], report, () => path.join(dir, 'raw.mp3'), false)).toMatchObject({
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

  it('starts a batch above the balance and stops at the margin', () => {
    const plan = readPlan(subscription('creator', 100_000, 121_000));
    expect(plan.remaining).toBe(21_000);
    expect(planRefusal(plan, 25_000)).toBeUndefined();
    expect(creditStop(21_000, 400)).toBe(false);
    expect(creditStop(CREDIT_MARGIN + 399, 400)).toBe(true);
    expect(creditStop(CREDIT_MARGIN + 400, 400)).toBe(false);
    const nearlyEmpty = readPlan(subscription('creator', 120_800, 121_000));
    expect(planRefusal(nearlyEmpty, 40)).toMatch(/margin/);
    expect(planRefusal(nearlyEmpty, 0)).toBeUndefined();
  });

  it('reads a recorded Creator subscription as commercial, with its balance and reset', () => {
    // Recorded from GET /v1/user/subscription on 2026-12-06 (fields only, no secrets).
    const recorded = JSON.parse(
      readFileSync(path.join(import.meta.dirname, 'fixtures', 'subscription-creator.json'), 'utf8'),
    ) as Subscription;
    const text = JSON.stringify(recorded);
    expect(text).not.toMatch(/sk_|xi_api_key|@|user_id|workspace_id/);
    const plan = readPlan(recorded);
    expect(plan).toMatchObject({
      tier: 'creator',
      status: 'active',
      used: 44_644,
      limit: 131_000,
      remaining: 86_356,
      commercial: true,
      usageBilling: false,
      overageCap: 0,
      resetsAt: '2026-12-06T07:53:49.000Z',
    });
    expect(planRefusal(plan, 25_696)).toBeUndefined();
    expect(describePlan(plan)).toContain('usage-based billing: off');
  });

  it('matches tiers by name and needs a paying status', () => {
    for (const tier of ['starter', 'creator', 'pro', 'scale_2024_08_10', 'growing_business']) {
      expect(commercialTier(tier)).toBe(true);
    }
    for (const tier of ['free', 'payg', 'go', 'trial', 'grant', 'grant_tier_1_2025_07_23']) {
      expect(commercialTier(tier)).toBe(false);
    }
    const lapsed = { ...subscription('creator', 0, 121_000), status: 'free_disabled' };
    expect(readPlan(lapsed).commercial).toBe(false);
    const unlimited = {
      ...subscription('pro', 0, 600_000),
      max_credit_limit_extension: 'unlimited',
    };
    expect(readPlan(unlimited)).toMatchObject({ usageBilling: true, overageCap: 'unlimited' });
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

  it('generates in the order of --only and stops at the credit margin', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'deeppull-gen-'));
    // cargo-full 11 credits, horn 9, brakes 17: room for exactly two files above the margin.
    const api = fakeApi('creator', CREDIT_MARGIN + 11 + 9 + 16);
    const log = vi.fn();
    const summary = await generateAudio(options(dir, ['cargo-full', 'horn', 'brakes']), {
      env: { ELEVENLABS_API_KEY: FAKE_KEY },
      log,
      fetch: api.fetch,
    });
    expect(summary.generated).toBe(2);
    expect(summary.stoppedForCredits).toMatch(/brakes/);
    expect(existsSync(path.join(dir, 'raw', 'sfx', 'cargo-full.mp3'))).toBe(true);
    expect(existsSync(path.join(dir, 'raw', 'sfx', 'brakes.mp3'))).toBe(false);
    const logged = log.mock.calls.map((call) => String(call[0])).join('\n');
    expect(logged).toContain('Developers, API Keys, edit the key, Credit limit');
  });

  it('calls nothing in a dry run', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'deeppull-gen-'));
    const api = fakeApi('creator', 121_000);
    const summary = await generateAudio(
      { ...options(dir, []), dryRun: true },
      { env: {}, log: () => undefined, fetch: api.fetch },
    );
    expect(summary.generated).toBe(0);
    expect(summary.estimatedCredits).toBeGreaterThan(10_000);
    expect(api.calls).toEqual([]);
  });

  it('stops before a file that would cross the --cap, resumable', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'deeppull-gen-'));
    const api = fakeApi('creator', 121_000);
    const log = vi.fn();
    const summary = await generateAudio(
      { ...options(dir, ['cargo-full', 'horn', 'brakes']), cap: 25 },
      { env: { ELEVENLABS_API_KEY: FAKE_KEY }, log, fetch: api.fetch },
    );
    expect(summary.generated).toBe(2);
    expect(summary.stoppedForCredits).toMatch(/cap of 25 credits/);
    const logged = log.mock.calls.map((call) => String(call[0])).join('\n');
    expect(logged).toContain('vehicle: 2 files, about 26 credits');
    expect(logged).toContain('cap: 25 credits (the batch is larger');
    expect(parseAudioCommand(['sfx', '--cap', '300'])).toMatchObject({ options: { cap: 300 } });
    expect(parseAudioCommand(['sfx', '--cap', 'x']).kind).toBe('error');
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
  const measured = parseLoudnorm(
    'noise\n{\n"input_i" : "-24.10",\n"input_tp" : "-6.20",\n"input_lra" : "3.10",\n"input_thresh" : "-34.5"\n}\n',
  );

  it('parses a loudnorm measurement and picks the gain stage per category', () => {
    expect(measured).toEqual({
      integratedLufs: -24.1,
      truePeakDb: -6.2,
      lra: 3.1,
      threshold: -34.5,
    });
    // Foley at -32 LUFS: 7.9 dB down.
    expect(gainFilter(firstJob('footstep-gravel'), measured)).toBe('volume=-7.90dB');
    // An impact aims at -20 LUFS, but its ceiling is -3 dBTP: the peak wins (-3.5 + 6.2).
    expect(gainFilter(firstJob('impact-stone'), measured)).toBe('volume=2.70dB');
    // Ambience at -30 LUFS.
    expect(gainFilter(firstJob('ambience-night'), measured)).toBe('volume=-5.90dB');
    // An entry level overrides its category (the museum room tone at -36 LUFS).
    expect(gainFilter(firstJob('ambience-museum'), measured)).toBe('volume=-11.90dB');
    // Voice: compressor already applied, gain to -18 LUFS, oversampled limiter.
    const [voice] = voiceJobs();
    if (voice === undefined) throw new Error('no voice job');
    expect(gainFilter(voice, measured)).toBe(
      'volume=6.10dB,aresample=176400,alimiter=limit=0.794:level=false:latency=true:attack=2:release=40,aresample=44100',
    );
    // A file too short or quiet to measure is aimed at the target plus a typical crest factor.
    const unmeasurable = { ...measured, integratedLufs: -Infinity };
    expect(gainFilter(voice, unmeasurable)).toBe('volume=2.20dB');
    expect(linearGainDb({ lufs: -30, truePeakDb: -1 }, unmeasurable)).toBeCloseTo(-9.8, 5);
  });

  it('trims one-shots, leaves loops whole, and measures one-shots padded', () => {
    const loop = firstJob('bubbles');
    const tick = firstJob('ui-hover');
    expect(trimFilter(loop)).toEqual([]);
    expect(shapeFilter({ ...loop, channel: 'voice' })).toEqual([VOICE_COMPRESSOR]);
    expect(shapeFilter(tick)).toEqual(trimFilter(tick));
    expect(trimFilter(tick).join(',')).toContain('atrim=end=0.225');
    expect(measureFilter(tick).at(-1)).toBe(MEASURE_PAD);
    expect(measureFilter(loop)).toEqual([]);
  });

  it('processes a file again when its level target changes', () => {
    const job = firstJob('horn');
    expect(processingHash(job, 'raw')).toBe(processingHash(job, 'raw'));
    expect(processingHash({ ...job, level: { lufs: -30, truePeakDb: -1 } }, 'raw')).not.toBe(
      processingHash(job, 'raw'),
    );
  });

  /** A stereo test loop whose end does not meet its start: a ramp from -0.5 to 0.5. */
  function rampLoop(frames: number): Float32Array {
    const samples = new Float32Array(frames * 2);
    for (let frame = 0; frame < frames; frame += 1) {
      const value = -0.5 + frame / frames;
      samples[frame * 2] = value;
      samples[frame * 2 + 1] = value * 0.5;
    }
    return samples;
  }

  it('crossfades the loop point so the end runs into the start', () => {
    const rate = 1_000;
    const raw = rampLoop(2_000);
    expect(seamCheck(raw, 2, rate).ok).toBe(false); // a jump of about 1.0 at the seam
    const fade = 200;
    const looped = crossfadeLoop(raw, 2, fade);
    expect(looped).toHaveLength((2_000 - fade) * 2);
    const check = seamCheck(looped, 2, rate);
    expect(check.ok).toBe(true);
    expect(check.jump).toBeLessThan(0.01);
    // Past the crossfade the source is untouched.
    expect(looped[fade * 2 + 10]).toBe(raw[fade * 2 + 10]);
    // Rotating a loop keeps it a circle: the old seam is now inside, still continuous.
    const rotated = rotateLoop(looped, 2, 500);
    expect(rotated).toHaveLength(looped.length);
    expect(rotated[0]).toBe(looped[1_000]);
    expect(seamCheck(rotated, 2, rate).jump).toBeLessThan(0.01);
    // A fade longer than half the loop is clamped.
    expect(crossfadeLoop(raw, 2, 5_000)).toHaveLength(1_000 * 2);
  });

  it('fails the seam check of a loop that fades out at its end', () => {
    const rate = 1_000;
    const frames = 4_000;
    const samples = new Float32Array(frames);
    for (let frame = 0; frame < frames; frame += 1) {
      const envelope = frame > frames - 400 ? (frames - frame) / 400 : 1;
      samples[frame] = 0.5 * Math.sin(frame * 0.3) * envelope;
    }
    const check = seamCheck(samples, 1, rate);
    expect(check.levelDb).toBeGreaterThan(6);
    expect(check.ok).toBe(false);
    // The calmest place for the seam is inside the steady part, not in the fade.
    const boundary = calmestBoundary(samples, 1, rate);
    expect(boundary).toBeGreaterThan(0);
    expect(boundary).toBeLessThan(frames - 400);
    expect(seamCheck(rotateLoop(samples, 1, boundary), 1, rate).levelDb).toBeLessThan(6);
    expect(loopCrossfadeSeconds(20)).toBe(0.75);
    expect(loopCrossfadeSeconds(4)).toBeCloseTo(0.32, 5);
    expect(loopCrossfadeSeconds(0.2)).toBe(0.05);
  });

  const env: Record<string, string | undefined> = {};
  loadPipelineEnv(env);
  const tools = resolveTools(env);
  const hasFfmpeg = spawnSync(tools.ffmpeg, ['-version']).status === 0;

  function makeRaw(dir: string, name: string, expression: string): string {
    const raw = path.join(dir, name);
    const made = spawnSync(tools.ffmpeg, [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      expression,
      raw,
    ]);
    expect(made.status).toBe(0);
    return raw;
  }

  it.skipIf(!hasFfmpeg)(
    'encodes a one-shot to 44.1 kHz MP3 at its category level under the ceiling',
    () => {
      const dir = mkdtempSync(path.join(tmpdir(), 'deeppull-ffmpeg-'));
      // Half a second of silence, then a loud 0.6 s tone at 48 kHz: trimmed, resampled, leveled.
      const raw = makeRaw(
        dir,
        'raw.wav',
        'aevalsrc=if(gt(t\\,0.5)\\,0.99*sin(2*PI*440*t)\\,0):s=48000:d=1.1',
      );
      const horn = firstJob('horn');
      const out = path.join(dir, 'horn.mp3');
      const result = processFile(tools, horn, raw, out);
      expect(result.truePeakDb).toBeLessThanOrEqual(MAX_TRUE_PEAK_DB);
      expect(result.seconds).toBeGreaterThan(0.5);
      expect(result.seconds).toBeLessThan(0.75);
      expect(sampleRateOf(tools, out)).toBe(44_100);
      expect(result.targetLufs).toBe(-24);
      expect(result.integratedLufs).not.toBeNull();
      expect(Math.abs((result.integratedLufs ?? 0) - -24)).toBeLessThan(1);
      // The same raw as a footstep lands 8 dB lower (foley at -32 LUFS).
      const step = processFile(tools, firstJob('footstep-gravel'), raw, path.join(dir, 'step.mp3'));
      expect(Math.abs((step.integratedLufs ?? 0) - -32)).toBeLessThan(1);
      // As an impact the -3 dBTP ceiling holds.
      const hit = processFile(tools, firstJob('impact-stone'), raw, path.join(dir, 'hit.mp3'));
      expect(hit.truePeakDb).toBeLessThanOrEqual(-3);
    },
  );

  it.skipIf(!hasFfmpeg)('crossfades a loop and checks the seam of the encoded file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'deeppull-ffmpeg-'));
    // Four seconds of brown-ish noise whose level ramps up: the raw seam jumps.
    const raw = makeRaw(
      dir,
      'loop.wav',
      'aevalsrc=(0.05+0.2*t)*sin(2*PI*90*t)+(0.02+0.05*t)*random(0):s=44100:d=4',
    );
    const job = firstJob('tire-roll-gravel');
    const out = path.join(dir, 'loop.mp3');
    const result = processFile(tools, job, raw, out);
    expect(result.crossfadeSeconds).toBeCloseTo(0.32, 5);
    expect(result.seconds).toBeCloseTo(4 - 0.32, 1);
    expect(result.seam?.levelDb).toBeLessThan(6);
    const decoded = decodePcm(tools, out, 1);
    expect(seamCheck(decoded, 1, 44_100).ok).toBe(true);
    expect(Math.abs((result.integratedLufs ?? 0) - -26)).toBeLessThan(1);
  });
});
