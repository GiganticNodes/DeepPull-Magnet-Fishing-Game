import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { HELP_TEXT, parseCommand, type PipelineOptions } from '../src/options.ts';
import { DEFAULT_PATHS } from '../src/paths.ts';

const CWD = path.resolve('/work/tools/asset-pipeline');

function run(argv: string[], env: Record<string, string | undefined> = {}): PipelineOptions {
  const command = parseCommand(argv, env, CWD);
  if (command.kind !== 'run') throw new Error(`Expected options, got ${command.kind}.`);
  return command.options;
}

describe('parseCommand', () => {
  it('takes the options after the `--` that pnpm passes through', () => {
    expect(run(['--', '--texture-mode', 'ktx2', '--force'])).toMatchObject({
      textureMode: 'ktx2',
      force: true,
    });
  });

  it('uses the repository defaults without arguments', () => {
    expect(run([])).toEqual({
      source: DEFAULT_PATHS.source,
      sourceExplicit: false,
      generationManifest: DEFAULT_PATHS.generationManifest,
      webManifest: DEFAULT_PATHS.webManifest,
      out: DEFAULT_PATHS.out,
      available: DEFAULT_PATHS.available,
      report: DEFAULT_PATHS.report,
      textureMode: 'auto',
      toktx: undefined,
      force: false,
      dryRun: false,
    });
  });

  it('resolves relative paths against INIT_CWD, the folder pnpm was started from', () => {
    const callerFolder = path.resolve('/work');
    const options = run(['--source', 'assets', '--out', 'public'], { INIT_CWD: callerFolder });
    expect(options.source).toBe(path.join(callerFolder, 'assets'));
    expect(options.sourceExplicit).toBe(true);
    expect(options.out).toBe(path.join(callerFolder, 'public'));
    expect(run(['--report', 'r.json']).report).toBe(path.join(CWD, 'r.json'));
  });

  it('reads the flags and the texture mode', () => {
    const options = run(['--force', '--dry-run', '--texture-mode', 'png']);
    expect(options.force).toBe(true);
    expect(options.dryRun).toBe(true);
    expect(options.textureMode).toBe('png');
  });

  it('takes toktx from --toktx before TOKTX_PATH', () => {
    const fromEnv = path.resolve('/tools/ktx/toktx.exe');
    expect(run([], { TOKTX_PATH: fromEnv }).toktx).toBe(fromEnv);
    expect(run(['--toktx', 'bin/toktx'], { TOKTX_PATH: fromEnv }).toktx).toBe(
      path.join(CWD, 'bin', 'toktx'),
    );
    expect(run([], { TOKTX_PATH: '  ' }).toktx).toBeUndefined();
  });

  it('rejects unknown options, unknown texture modes, empty paths, and positionals', () => {
    expect(parseCommand(['--nope'], {}, CWD).kind).toBe('error');
    expect(parseCommand(['stray'], {}, CWD).kind).toBe('error');
    const mode = parseCommand(['--texture-mode', 'webp'], {}, CWD);
    expect(mode).toEqual({
      kind: 'error',
      message: 'Unknown --texture-mode "webp": use auto, png, ktx2.',
    });
    expect(parseCommand(['--out', ''], {}, CWD).kind).toBe('error');
  });

  it('prints the help', () => {
    expect(parseCommand(['--help'], {}, CWD)).toEqual({ kind: 'help', text: HELP_TEXT });
    expect(parseCommand(['-h'], {}, CWD).kind).toBe('help');
    expect(HELP_TEXT).toContain('--texture-mode');
  });
});
