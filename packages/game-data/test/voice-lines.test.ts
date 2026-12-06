import { describe, expect, it } from 'vitest';

import {
  CHARACTER_IDS,
  DIALOGUE,
  RETIRED_VOICE_IDS,
  TUTORIAL_SCRIPT,
  VOICE_LINES,
  tipVoiceId,
  tutorialVoiceId,
  voiceLineFor,
} from '../src/index.ts';

describe('VOICE_LINES', () => {
  it('speaks every dialogue and tutorial line once (70 lines, runbook section 3.2)', () => {
    expect(VOICE_LINES).toHaveLength(70);
    const tutorialLines = TUTORIAL_SCRIPT.reduce((sum, cue) => sum + cue.lines.length, 0);
    expect(tutorialLines).toBe(11);
  });

  it('has unique ids and unique speaker and text pairs', () => {
    expect(new Set(VOICE_LINES.map((line) => line.id)).size).toBe(VOICE_LINES.length);
    expect(new Set(VOICE_LINES.map((line) => `${line.speaker}|${line.text}`)).size).toBe(
      VOICE_LINES.length,
    );
  });

  it('uses the runbook ids', () => {
    const ids = VOICE_LINES.map((line) => line.id);
    expect(ids).toContain('vo-mer-greeting');
    expect(ids).toContain('vo-mer-sold-legendary');
    expect(ids).toContain('vo-mec-upgrade-bomb-kit');
    expect(ids).toContain('vo-fue-low-fuel');
    expect(ids).toContain('vo-cur-set-completed');
    expect(ids).toContain('vo-ven-idle-3');
    expect(ids).toContain('vo-kid-mission-5');
    expect(ids).toContain(tipVoiceId('hazards'));
    expect(ids).toContain(tutorialVoiceId('strain', 2));
    expect(tutorialVoiceId('strain', 2)).toBe('vo-tut-strain-3');
  });

  it('counts the lines per voice as the runbook does', () => {
    const count = (speaker: string) =>
      VOICE_LINES.filter((line) => line.speaker === speaker).length;
    expect(count('angler')).toBe(17);
    expect(count('merchant')).toBe(12);
    expect(count('mechanic')).toBe(13);
    expect(count('kid')).toBe(10);
    expect(count('curator')).toBe(8);
    expect(count('fuelAttendant')).toBe(6);
    expect(count('streetVendor')).toBe(4);
    expect(CHARACTER_IDS.every((id) => count(id) > 0)).toBe(true);
  });

  it('never gives a retired id to another line (the permit line, ADR 0014; murky, ADR 0015)', () => {
    const ids = VOICE_LINES.map((line) => line.id);
    expect(RETIRED_VOICE_IDS.has('vo-mer-idle-3')).toBe(true);
    expect(RETIRED_VOICE_IDS.has('vo-ang-tip-cooldown')).toBe(true);
    expect(RETIRED_VOICE_IDS.has('vo-tut-first-casts-3')).toBe(true);
    expect(VOICE_LINES.some((line) => /murky|cooldown/i.test(line.text))).toBe(false);
    for (const retired of RETIRED_VOICE_IDS) expect(ids).not.toContain(retired);
    expect(voiceLineFor('merchant', DIALOGUE.merchant.idle[2] ?? '')?.id).toBe('vo-mer-idle-4');
    expect(voiceLineFor('merchant', DIALOGUE.merchant.idle[3] ?? '')?.id).toBe('vo-mer-idle-5');
    expect(VOICE_LINES.some((line) => /permit/i.test(line.text))).toBe(false);
  });

  it('finds the recording of a subtitle by its speaker and text only', () => {
    expect(voiceLineFor('merchant', DIALOGUE.merchant.greeting)?.id).toBe('vo-mer-greeting');
    expect(voiceLineFor('angler', DIALOGUE.merchant.greeting)).toBeUndefined();
    expect(voiceLineFor('kid', 'Something nobody says.')).toBeUndefined();
  });
});
