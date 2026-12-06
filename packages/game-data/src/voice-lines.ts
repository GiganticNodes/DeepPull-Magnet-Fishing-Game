import {
  DIALOGUE,
  TUTORIAL_SCRIPT,
  type CharacterId,
  type MechanicFamily,
  type TipId,
  type TutorialCueId,
} from './dialogue.ts';
import { TIERS } from './tiers.ts';
import { TIER_INDICES } from './types.ts';

/**
 * The spoken version of every dialogue line (docs/runbooks/sfx-elevenlabs.md section 3.2): one
 * stable id per subtitle line of `DIALOGUE` and `TUTORIAL_SCRIPT`, the character who says it, and
 * the exact text the subtitle shows. The asset pipeline speaks the text with the character's
 * voice and writes `/assets/audio/voice/<id>.mp3`; the client plays that file when the subtitle
 * shows the same line. A changed text gets a new recording, never a new id.
 */

/** Short id prefixes per character, as in the runbook. */
const SPEAKER_PREFIX: Readonly<Record<CharacterId, string>> = {
  merchant: 'mer',
  mechanic: 'mec',
  fuelAttendant: 'fue',
  curator: 'cur',
  streetVendor: 'ven',
  kid: 'kid',
  angler: 'ang',
};

/**
 * Ids of lines that were cut from the dialogue. They are never given to another line, so an old
 * recording can never play under a new subtitle. `vo-mer-idle-3` spoke about lake permits, retired
 * with them (ADR 0014). `vo-ang-tip-cooldown` and `vo-tut-first-casts-3` spoke about murky cells,
 * retired with the cell cooldown (ADR 0015).
 */
export const RETIRED_VOICE_IDS: ReadonlySet<string> = new Set([
  'vo-mer-idle-3',
  'vo-ang-tip-cooldown',
  'vo-tut-first-casts-3',
]);

/** The family names in voice ids (`bombKit` becomes `bomb-kit`). */
function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

export interface VoiceLine {
  /** Stable file id, for example `vo-mer-greeting`. */
  readonly id: string;
  readonly speaker: CharacterId;
  /** The subtitle text, spoken word for word. */
  readonly text: string;
}

function build(): readonly VoiceLine[] {
  const lines: VoiceLine[] = [];
  const id = (speaker: CharacterId, suffix: string): string =>
    `vo-${SPEAKER_PREFIX[speaker]}-${suffix}`;
  const add = (speaker: CharacterId, suffix: string, text: string): void => {
    lines.push({ id: id(speaker, suffix), speaker, text });
  };
  const common = (speaker: CharacterId, greeting: string, idle: readonly string[]): void => {
    add(speaker, 'greeting', greeting);
    // Idle lines are numbered in order, skipping the numbers of retired lines.
    let number = 0;
    for (const text of idle) {
      do number += 1;
      while (RETIRED_VOICE_IDS.has(id(speaker, `idle-${number}`)));
      add(speaker, `idle-${number}`, text);
    }
  };

  const { merchant, mechanic, fuelAttendant, curator, streetVendor, kid, angler } = DIALOGUE;
  common('merchant', merchant.greeting, merchant.idle);
  TIER_INDICES.forEach((tier) => {
    add('merchant', `sold-${TIERS[tier].name.toLowerCase()}`, merchant.tierSold[tier]);
  });
  add('merchant', 'first-sale-tip', merchant.firstSaleTip);

  common('mechanic', mechanic.greeting, mechanic.idle);
  for (const [family, text] of Object.entries(mechanic.upgrade) as [MechanicFamily, string][]) {
    add('mechanic', `upgrade-${kebab(family)}`, text);
  }

  common('fuelAttendant', fuelAttendant.greeting, fuelAttendant.idle);
  add('fuelAttendant', 'low-fuel', fuelAttendant.lowFuel);
  add('fuelAttendant', 'tow', fuelAttendant.tow);

  common('curator', curator.greeting, curator.idle);
  add('curator', 'first-discovery', curator.firstDiscovery);
  add('curator', 'set-completed', curator.setCompleted);

  common('streetVendor', streetVendor.greeting, streetVendor.idle);

  common('kid', kid.greeting, kid.idle);
  kid.missions.forEach((text, mission) => {
    add('kid', `mission-${mission}`, text);
  });
  add('kid', 'claim', kid.claim);

  common('angler', angler.greeting, angler.idle);
  for (const tip of angler.tips) add('angler', `tip-${tip.id}`, tip.text);

  for (const cue of TUTORIAL_SCRIPT) {
    cue.lines.forEach((text, index) => {
      lines.push({ id: tutorialVoiceId(cue.id, index), speaker: cue.speaker, text });
    });
  }
  return lines;
}

/** The voice id of line `index` of a tutorial cue (`vo-tut-first-casts-2`). */
export function tutorialVoiceId(cue: TutorialCueId, index: number): string {
  return `vo-tut-${kebab(cue)}-${index + 1}`;
}

/** The voice id of an angler tip. */
export function tipVoiceId(tip: TipId): string {
  return `vo-ang-tip-${tip}`;
}

/** Every spoken line, in the order of the runbook. */
export const VOICE_LINES: readonly VoiceLine[] = build();

const BY_SPEAKER_TEXT = new Map<string, VoiceLine>(
  VOICE_LINES.map((line) => [`${line.speaker}\n${line.text}`, line]),
);

/**
 * The spoken line of a subtitle: the line that character says with exactly that text, or
 * undefined (a subtitle without a recording stays silent). The client never builds an id from
 * game state; it matches the text it already shows.
 */
export function voiceLineFor(speaker: CharacterId, text: string): VoiceLine | undefined {
  return BY_SPEAKER_TEXT.get(`${speaker}\n${text}`);
}
