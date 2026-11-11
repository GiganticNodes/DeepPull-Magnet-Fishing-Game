import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { PLAYER_CAP } from '@deeppull/game-data';

import {
  DEPLOYMENTS_ROOT,
  deploymentFile,
  deploymentRecord,
  isDeployNetwork,
  readPendingSeason,
  refuseExistingDeployment,
  writeDeploymentRecord,
  writePendingSeason,
} from '../../tasks/season-files.ts';
import { SeasonScriptStop, type PendingSeason } from '../../tasks/season-window.ts';

const GAME = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

const pending: PendingSeason = {
  season: 'live',
  seasonStart: 1_796_774_400n,
  seasonEnd: 1_796_774_400n + 2_592_000n,
  playerCap: PLAYER_CAP,
  deployBlock: 9_876_543n,
};

void describe('season deployment files', function () {
  let root = '';

  before(async function () {
    root = await mkdtemp(path.join(tmpdir(), 'deep-pull-deploy-'));
  });

  after(async function () {
    await rm(root, { recursive: true, force: true });
  });

  void it('records a season where @deeppull/fhe-client reads it', function () {
    assert.equal(
      deploymentFile('sepolia', 'live'),
      path.join(DEPLOYMENTS_ROOT, 'sepolia', 'live.json'),
    );
    assert.equal(path.basename(DEPLOYMENTS_ROOT), 'deployments');
    assert.equal(isDeployNetwork('sepolia'), true);
    assert.equal(isDeployNetwork('localhost'), true);
    assert.equal(isDeployNetwork('hardhatMainnet'), false);
  });

  void it('builds a record with exactly the fields of the fhe-client codegen', function () {
    const record = deploymentRecord(pending, 'sepolia', 11_155_111, GAME);
    assert.deepEqual(Object.keys(record), [
      'season',
      'network',
      'chainId',
      'game',
      'seasonStart',
      'seasonEnd',
      'playerCap',
      'deployBlock',
    ]);
    assert.deepEqual(record, {
      season: 'live',
      network: 'sepolia',
      chainId: 11_155_111,
      game: GAME,
      seasonStart: 1_796_774_400,
      seasonEnd: 1_799_366_400,
      playerCap: PLAYER_CAP,
      deployBlock: 9_876_543,
    });
  });

  void it('writes the record and then refuses a second deployment', async function () {
    const file = deploymentFile('sepolia', 'live', root);
    await refuseExistingDeployment(file, 'sepolia', 'live');

    const record = deploymentRecord(pending, 'sepolia', 11_155_111, GAME);
    await writeDeploymentRecord(file, record);
    const text = await readFile(file, 'utf8');
    assert.equal(text, `${JSON.stringify(record, null, 2)}\n`);

    await assert.rejects(
      refuseExistingDeployment(file, 'sepolia', 'live'),
      /already deployed on sepolia.*Nothing was sent.*immutable/s,
    );
    // A deliberate stop: the script prints the message without a stack.
    await assert.rejects(refuseExistingDeployment(file, 'sepolia', 'live'), SeasonScriptStop);
  });

  void it('never overwrites a record that appeared during the deployment', async function () {
    const file = deploymentFile('sepolia', 'showcase', root);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, 'the first deployment\n', 'utf8');

    const record = deploymentRecord(
      { ...pending, season: 'showcase', seasonEnd: pending.seasonStart + 172_800n },
      'sepolia',
      11_155_111,
      GAME,
    );
    await assert.rejects(writeDeploymentRecord(file, record), /already deployed on sepolia/);
    assert.equal(await readFile(file, 'utf8'), 'the first deployment\n');
  });

  void it('tells a rehearsal how to start again on a new local node', async function () {
    const file = deploymentFile('localhost', 'live', root);
    await writeDeploymentRecord(file, deploymentRecord(pending, 'localhost', 31_337, GAME));
    await assert.rejects(
      refuseExistingDeployment(file, 'localhost', 'live'),
      /already deployed on localhost.*delete the file to rehearse again/s,
    );
  });

  void it('keeps the window of a started deployment for a resumed run', async function () {
    const file = path.join(root, 'ignition', 'deployments', 'sepolia-live', 'season-window.json');
    assert.equal(await readPendingSeason(file, 'live'), undefined);
    await writePendingSeason(file, pending);
    assert.deepEqual(await readPendingSeason(file, 'live'), pending);
    await assert.rejects(readPendingSeason(file, 'showcase'), /another season/);
  });
});
