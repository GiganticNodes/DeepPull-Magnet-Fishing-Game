import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { LIVE_SEASON_SECONDS, PLAYER_CAP, SHOWCASE_SEASON_SECONDS } from '@deeppull/game-data';

import {
  isSeasonName,
  isoTime,
  parsePendingSeason,
  parseSeasonStart,
  resumeCheck,
  resumedWindow,
  seasonSeconds,
  seasonWindow,
  serializePendingSeason,
  type PendingSeason,
} from '../../tasks/season-window.ts';

/** 2026-12-03T00:00:00Z, the showcase deployment day of PRD section 17. */
const DECEMBER_3 = 1_796_256_000n;

void describe('season window', function () {
  void it('starts a showcase season at the chain time and runs it for 48 hours', function () {
    const window = seasonWindow('showcase', DECEMBER_3, {});
    assert.deepEqual(window, {
      seasonStart: DECEMBER_3,
      seasonEnd: DECEMBER_3 + BigInt(SHOWCASE_SEASON_SECONDS),
      playerCap: PLAYER_CAP,
    });
    assert.equal(seasonSeconds('showcase'), 172_800n);
  });

  void it('runs a live season for 30 days with the same player cap', function () {
    const window = seasonWindow('live', DECEMBER_3, {});
    assert.equal(window.seasonEnd - window.seasonStart, BigInt(LIVE_SEASON_SECONDS));
    assert.equal(seasonSeconds('live'), 2_592_000n);
    assert.equal(window.playerCap, PLAYER_CAP);
  });

  void it('moves the start to a later SEASON_START and keeps the length', function () {
    const window = seasonWindow('live', DECEMBER_3, { SEASON_START: '2026-12-09T12:00:00Z' });
    assert.equal(isoTime(window.seasonStart), '2026-12-09T12:00:00Z');
    assert.equal(isoTime(window.seasonEnd), '2027-01-08T12:00:00Z');
  });

  void it('accepts a SEASON_START equal to the chain time', function () {
    const window = seasonWindow('showcase', DECEMBER_3, { SEASON_START: '2026-12-03' });
    assert.equal(window.seasonStart, DECEMBER_3);
  });

  void it('ignores an empty SEASON_START', function () {
    assert.equal(
      seasonWindow('showcase', DECEMBER_3, { SEASON_START: '  ' }).seasonStart,
      DECEMBER_3,
    );
  });

  void it('refuses a SEASON_START in the past', function () {
    assert.throws(
      () => seasonWindow('showcase', DECEMBER_3, { SEASON_START: '2026-12-02T23:59:59Z' }),
      /lies in the past: the chain time is 2026-12-03T00:00:00Z/,
    );
  });

  void it('names the two season instances', function () {
    assert.equal(isSeasonName('live'), true);
    assert.equal(isSeasonName('showcase'), true);
    assert.equal(isSeasonName('dev'), false);
  });
});

void describe('SEASON_START', function () {
  void it('reads a date as midnight UTC', function () {
    assert.equal(parseSeasonStart('2026-12-03'), DECEMBER_3);
  });

  void it('reads a time in UTC or with an offset', function () {
    assert.equal(parseSeasonStart('2026-12-03T10:00Z'), DECEMBER_3 + 36_000n);
    assert.equal(parseSeasonStart('2026-12-03T10:00:30Z'), DECEMBER_3 + 36_030n);
    assert.equal(parseSeasonStart('2026-12-03T17:00:00+07:00'), DECEMBER_3 + 36_000n);
    assert.equal(parseSeasonStart('2026-12-02T20:00:00-04:00'), DECEMBER_3);
  });

  void it('refuses a time without a zone, which would depend on the machine', function () {
    assert.throws(() => parseSeasonStart('2026-12-03T10:00'), /ISO date/);
  });

  void it('refuses impossible dates and times', function () {
    for (const text of [
      '2026-02-30',
      '2026-13-01',
      '2026-12-03T24:00:00Z',
      '2026-12-03T10:60Z',
      '2026-12-03T10:00:60Z',
      '2026-12-03T10:00:00+24:00',
    ]) {
      assert.throws(() => parseSeasonStart(text), /ISO date/, text);
    }
  });

  void it('refuses other formats', function () {
    for (const text of ['', 'tomorrow', '1796256000', '03/12/2026', '2026-12-03T10:00:00.500Z']) {
      assert.throws(() => parseSeasonStart(text), /ISO date/, text);
    }
  });
});

void describe('pending season window', function () {
  const pending: PendingSeason = {
    season: 'showcase',
    seasonStart: DECEMBER_3,
    seasonEnd: DECEMBER_3 + 172_800n,
    playerCap: PLAYER_CAP,
    deployBlock: 9_876_543n,
  };

  void it('survives a round trip through its file', function () {
    const text = serializePendingSeason(pending);
    assert.ok(text.endsWith('}\n'));
    assert.deepEqual(parsePendingSeason(text, 'showcase', 'window.json'), pending);
  });

  void it('refuses a file of another season', function () {
    const text = serializePendingSeason(pending);
    assert.throws(() => parsePendingSeason(text, 'live', 'window.json'), /another season/);
  });

  void it('refuses a window that does not last the season length', function () {
    const text = serializePendingSeason({ ...pending, seasonEnd: pending.seasonEnd + 1n });
    assert.throws(() => parsePendingSeason(text, 'showcase', 'window.json'), /season length/);
  });

  void it('refuses another player cap and damaged files', function () {
    const text = serializePendingSeason({ ...pending, playerCap: PLAYER_CAP + 1 });
    assert.throws(() => parsePendingSeason(text, 'showcase', 'window.json'), /playerCap/);
    assert.throws(() => parsePendingSeason('{', 'showcase', 'window.json'), /not valid JSON/);
    assert.throws(() => parsePendingSeason('[]', 'showcase', 'window.json'), /another season/);
    assert.throws(
      () =>
        parsePendingSeason(
          '{"season":"showcase","seasonStart":"1","seasonEnd":2,"playerCap":32,"deployBlock":0}',
          'showcase',
          'window.json',
        ),
      /seasonStart must be a whole number/,
    );
  });

  void it('resumes with the stored window', function () {
    assert.deepEqual(resumedWindow(pending, {}), {
      seasonStart: pending.seasonStart,
      seasonEnd: pending.seasonEnd,
      playerCap: PLAYER_CAP,
    });
    assert.equal(resumedWindow(pending, { SEASON_START: '2026-12-03' }).seasonStart, DECEMBER_3);
  });

  void it('refuses to resume with another SEASON_START', function () {
    assert.throws(
      () => resumedWindow(pending, { SEASON_START: '2026-12-04' }),
      /resumes with that window/,
    );
  });
});

void describe('resuming a deployment', function () {
  const window = { seasonStart: DECEMBER_3, seasonEnd: DECEMBER_3 + 1_000n, playerCap: PLAYER_CAP };

  void it('resumes a window that has barely begun', function () {
    assert.equal(resumeCheck(window, DECEMBER_3 - 5n), 'ok');
    assert.equal(resumeCheck(window, DECEMBER_3 + 250n), 'ok');
  });

  void it('warns once more than a quarter of the window has passed', function () {
    assert.equal(resumeCheck(window, DECEMBER_3 + 251n), 'late');
  });

  void it('refuses a window that is over, so the season name is not spent', function () {
    assert.equal(resumeCheck(window, DECEMBER_3 + 1_000n), 'ended');
    assert.equal(resumeCheck(window, DECEMBER_3 + 9_999n), 'ended');
  });
});
