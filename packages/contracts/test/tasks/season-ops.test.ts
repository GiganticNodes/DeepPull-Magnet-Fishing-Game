import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { parseSeasonOpsInvocation, seasonOpsShellCommand } from '../../tasks/season-ops-command.ts';

void describe('season operation wrappers', function () {
  void it('runs the script of season-ops with the arguments unchanged', function () {
    const invocation = parseSeasonOpsInvocation([
      'reveal',
      '--season',
      'showcase',
      '--network',
      'sepolia',
      '--max-steps',
      '3',
    ]);
    assert.deepEqual(invocation, {
      command: 'reveal',
      network: 'sepolia',
      args: ['--season', 'showcase', '--network', 'sepolia', '--max-steps', '3'],
    });
    assert.equal(
      seasonOpsShellCommand(invocation),
      'pnpm --filter @deeppull/season-ops run reveal --season showcase --network sepolia --max-steps 3',
    );
  });

  void it('takes an address and the equals form of the network', function () {
    const invocation = parseSeasonOpsInvocation([
      'smoke',
      '--network=localhost',
      '--game',
      '0x5FbDB2315678afecb367f032d93F642f64180aa3',
      '--fast-clock',
    ]);
    assert.equal(invocation.network, 'localhost');
    assert.equal(invocation.command, 'smoke');
  });

  void it('refuses an unknown script', function () {
    assert.throws(
      () => parseSeasonOpsInvocation(['deploy', '--network', 'sepolia']),
      /reveal, smoke/,
    );
  });

  void it('refuses a run without a known network', function () {
    assert.throws(() => parseSeasonOpsInvocation(['reveal', '--season', 'live']), /--network/);
    assert.throws(
      () => parseSeasonOpsInvocation(['reveal', '--network', 'mainnet']),
      /--network sepolia/,
    );
  });

  void it('refuses a repeated network, season, or game', function () {
    // The wrapper reads the first value and the script the last: neither may be repeated.
    for (const args of [
      ['--network', 'sepolia', '--network', 'localhost'],
      ['--network', 'sepolia', '--season', 'showcase', '--season=live'],
      ['--network=localhost', '--game', '0x01', '--game', '0x02'],
    ]) {
      assert.throws(() => parseSeasonOpsInvocation(['smoke', ...args]), /only once/);
    }
  });

  void it('refuses anything a shell would read as more than an argument', function () {
    for (const arg of ['live;whoami', 'a b', '$(id)', 'x|y', '"q"', '`t`', '&', '%PATH%']) {
      assert.throws(
        () => parseSeasonOpsInvocation(['reveal', '--network', 'sepolia', '--season', arg]),
        /never takes/,
      );
    }
  });
});
