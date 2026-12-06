import process from 'node:process';

import { loadRootEnv, rootEnvFile } from '@deeppull/config/env';

import { WORKSPACE_ROOT } from './paths.ts';

/**
 * The git ignored settings file of the repository (template: the root `.env.example`,
 * docs/adr/0012-single-root-env.md), found by walking up to `pnpm-workspace.yaml`. Undefined only
 * when this workspace was copied out of the repository.
 */
export const ENV_FILE: string | undefined = rootEnvFile(WORKSPACE_ROOT);

/**
 * The settings the pipeline reads from the root `.env`. Nothing else of the file (wallet keys of
 * the demo bot) is loaded, so it never reaches Blender, FFmpeg, or toktx through the environment.
 */
export const PIPELINE_ENV_NAMES = [
  'ELEVENLABS_API_KEY',
  'FFMPEG_PATH',
  'BLENDER_PATH',
  'TOKTX_PATH',
] as const;

/**
 * Loads the pipeline settings of the root `.env` into `env` when the file exists. A variable
 * already set to a non-empty value in the shell wins, and an empty value in the file means "not
 * set". Returns the names it set, never the values: the file holds the ElevenLabs key.
 */
export function loadPipelineEnv(
  env: Record<string, string | undefined> = process.env,
  file: string | undefined = ENV_FILE,
): readonly string[] {
  // An explicit undefined would make loadRootEnv fall back to the working folder.
  return file === undefined ? [] : loadRootEnv(env, file, PIPELINE_ENV_NAMES);
}
