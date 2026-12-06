import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';

import { loadPipelineEnv } from '../env.ts';
import { REPO_ROOT, WORKSPACE_ROOT } from '../paths.ts';
import { ElevenLabsClient, redactSecret } from './api.ts';
import type { JobKind } from './manifest.ts';
import { describePlan, readPlan } from './plan.ts';
import { buildAudio, generateAudio, type AudioOptions } from './run.ts';

export const AUDIO_HELP = `Deep Pull audio (ElevenLabs Sound Effects and text to speech)

Usage:
  pnpm --filter @deeppull/asset-pipeline audio:plan              plan tier and credit balance
  pnpm --filter @deeppull/asset-pipeline sfx:generate [-- opts]   sound effects, barks, ambience
  pnpm --filter @deeppull/asset-pipeline voice:generate [-- opts] spoken character lines
  pnpm --filter @deeppull/asset-pipeline audio:build [-- opts]    FFmpeg into apps/web/public

Generation reads ELEVENLABS_API_KEY from the root .env, checks the plan (commercial use and the
credit balance against the batch estimate) before any paid request, writes raw files into
assets-src/audio/<sfx|ambience|voice>/, and records each one in
tools/asset-pipeline/audio-report.json with a hash of its prompt, settings, and voice, so an
unchanged file is never paid for twice. The build trims, normalizes, and encodes them into
apps/web/public/assets/audio/ and lists the complete ids in
apps/web/src/assets/available-sounds.generated.json.

Options:
  --only <ids>   Comma separated sound slot ids, file names, or voice line ids
  --force        Generate (or process) again even when up to date
  --dry-run      Print the plan and the credit estimate per group; call nothing, write nothing
  --cap <n>      Spend at most n credits in this run; stop (resumable) before crossing it
  -h, --help     Show this help
`;

export type AudioCommand =
  | { readonly kind: 'plan' }
  | { readonly kind: 'generate' | 'build'; readonly options: AudioOptions }
  | { readonly kind: 'help' }
  | { readonly kind: 'error'; readonly message: string };

export const DEFAULT_AUDIO_PATHS = {
  rawRoot: path.join(REPO_ROOT, 'assets-src', 'audio'),
  outRoot: path.join(REPO_ROOT, 'apps', 'web', 'public', 'assets', 'audio'),
  report: path.join(WORKSPACE_ROOT, 'audio-report.json'),
  available: path.join(
    REPO_ROOT,
    'apps',
    'web',
    'src',
    'assets',
    'available-sounds.generated.json',
  ),
} as const;

export function parseAudioCommand(argv: readonly string[]): AudioCommand {
  const [verb, ...rest] = argv;
  let values;
  try {
    ({ values } = parseArgs({
      args: rest[0] === '--' ? rest.slice(1) : rest,
      strict: true,
      allowPositionals: false,
      options: {
        only: { type: 'string' },
        force: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        cap: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    }));
  } catch (error) {
    return { kind: 'error', message: error instanceof Error ? error.message : String(error) };
  }
  if (values.help === true || verb === undefined || verb === '--help' || verb === '-h') {
    return { kind: 'help' };
  }
  const only =
    values.only
      ?.split(',')
      .map((id) => id.trim())
      .filter((id) => id !== '') ?? [];
  let cap: number | undefined;
  if (values.cap !== undefined) {
    cap = Number(values.cap);
    if (!Number.isInteger(cap) || cap <= 0) {
      return { kind: 'error', message: `--cap needs a positive whole number of credits` };
    }
  }
  const base = {
    only,
    ...(cap === undefined ? {} : { cap }),
    force: values.force === true,
    dryRun: values['dry-run'] === true,
    ...DEFAULT_AUDIO_PATHS,
  };
  const kinds: Record<string, readonly JobKind[]> = {
    sfx: ['sfx'],
    voice: ['voice'],
    build: ['sfx', 'voice'],
  };
  switch (verb) {
    case 'plan':
      return { kind: 'plan' };
    case 'sfx':
    case 'voice':
      return { kind: 'generate', options: { ...base, kinds: kinds[verb] ?? [] } };
    case 'build':
      return { kind: 'build', options: { ...base, kinds: kinds.build ?? [] } };
    default:
      return { kind: 'error', message: `Unknown command ${verb}` };
  }
}

async function main(): Promise<number> {
  loadPipelineEnv();
  const command = parseAudioCommand(process.argv.slice(2));
  const log = (line: string) => {
    console.log(redactSecret(line, process.env.ELEVENLABS_API_KEY));
  };
  try {
    switch (command.kind) {
      case 'help':
        console.log(AUDIO_HELP);
        return 0;
      case 'error':
        console.error(command.message);
        console.error(AUDIO_HELP);
        return 1;
      case 'plan': {
        const client = new ElevenLabsClient({ apiKey: process.env.ELEVENLABS_API_KEY ?? '', log });
        log(describePlan(readPlan(await client.subscription())));
        return 0;
      }
      case 'generate': {
        const summary = await generateAudio(command.options, { env: process.env, log });
        log(
          `generated ${summary.generated}, skipped ${summary.skipped}, failed ${summary.failed.length}` +
            (summary.failed.length > 0 ? ` (${summary.failed.join(', ')})` : '') +
            `; credits: about ${summary.estimatedCredits} estimated` +
            (summary.measuredCredits === undefined
              ? ''
              : `, ${summary.measuredCredits} on the account counter`),
        );
        if (summary.refused !== undefined) return 2;
        if (summary.stoppedForCredits !== undefined) return 3;
        return summary.failed.length > 0 ? 1 : 0;
      }
      case 'build': {
        const summary = buildAudio(command.options, { env: process.env, log });
        log(
          `processed ${summary.processed}, up to date ${summary.upToDate}, missing ${summary.missing.length}, failed ${summary.failed.length}; ` +
            `complete: ${summary.availableSounds.length} sound slots, ${summary.availableVoice.length} voice lines`,
        );
        return summary.failed.length > 0 ? 1 : 0;
      }
    }
  } catch (error) {
    console.error(
      redactSecret(
        error instanceof Error ? error.message : String(error),
        process.env.ELEVENLABS_API_KEY,
      ),
    );
    return 1;
  }
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = await main();
}
