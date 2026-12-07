import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const cliPath = fileURLToPath(new URL('../src/cli.ts', import.meta.url));

function runCli(...args: string[]): string {
  return execFileSync(process.execPath, [cliPath, ...args], { encoding: 'utf8', stdio: 'pipe' });
}

interface Failure {
  readonly status: number;
  readonly stderr: string;
}

/** Exit code and error output of a CLI call that is expected to fail. */
function failure(...args: string[]): Failure {
  try {
    runCli(...args);
  } catch (error) {
    if (
      error instanceof Error &&
      'status' in error &&
      typeof error.status === 'number' &&
      'stderr' in error &&
      typeof error.stderr === 'string'
    ) {
      return { status: error.status, stderr: error.stderr };
    }
    throw error;
  }
  throw new Error(`The CLI accepted: ${args.join(' ')}`);
}

describe('economy simulator CLI', () => {
  it('prints the 13 steps and the totals', () => {
    const output = runCli('40', '--seed', '3');
    expect(output).toContain('players=40 finished=40');
    expect(output).toContain('Rope magnet level 2');
    expect(output).toContain('Electromagnet level 3');
    expect(output).toContain('median casts');
    expect(output).toContain('outcome share');
  });

  it('prints the same report for the same seed', () => {
    expect(runCli('20', '--seed', '8')).toBe(runCli('20', '--seed', '8'));
  });

  it('names the detector level it simulates', () => {
    expect(runCli('20', '--seed', '8', '--detector', '2')).toContain('detector level=2');
  });

  it('prints the per cast table of PRD 9.3 with --stages', () => {
    const output = runCli('--stages');
    expect(output).toContain('Village Pond');
    expect(output).toContain('Quarry Lake');
    expect(output).toContain('63.5');
    expect(output).toContain('1094.7');
  });

  it('prints the usage and exits with code 1 on an unknown flag', () => {
    const result = failure('--nope');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Usage:');
    expect(result.stderr).toContain('--nope');
  });

  it('prints the usage and exits with code 1 on a detector level outside 0 to 3', () => {
    const result = failure('--detector', '4');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Usage:');
  });

  it('prints the usage and exits with code 1 on a player count that is not a positive whole number', () => {
    for (const players of ['0', '2.5', 'many']) {
      const result = failure(players);
      expect(result.status, players).toBe(1);
      expect(result.stderr, players).toContain('Usage:');
    }
  });
});
