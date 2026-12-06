import type { CharacterId } from '@deeppull/game-data';

/**
 * The voice of each character for text to speech (docs/runbooks/sfx-elevenlabs.md section 3).
 * Only ElevenLabs premade voices, which the account lists under `GET /v2/voices` with the
 * category `premade`; never a cloned voice (the generator refuses any other category). The
 * genders follow the character models: the mechanic and the street vendor are women, the others
 * men, the kid a boy of ten to twelve.
 *
 * The premade set has no child voice. The kid uses Jessica (young, playful, bright) with a
 * slightly faster pace as the nearest; a child voice from the Voice Library can replace it later
 * by changing `voiceId` (every kid line is then generated again, because the voice is part of
 * each line's hash).
 */

/** The text to speech model: 1 credit per character on the website rate (help center). */
export const TTS_MODEL = 'eleven_multilingual_v2';

export interface CastVoice {
  readonly voiceId: string;
  /** The premade voice name, for the report and the credits. */
  readonly voiceName: string;
  readonly stability: number;
  readonly similarityBoost: number;
  readonly style: number;
  readonly speed: number;
  /** Fixed seed so a regenerated line sounds alike (best effort on the API side). */
  readonly seed: number;
}

export const VOICE_CAST: Readonly<Record<CharacterId, CastVoice>> = {
  // A trader in his late fifties: husky, wry, a little theatrical.
  merchant: {
    voiceId: 'N2lVS1w4EtoT3dr4eOWO',
    voiceName: 'Callum',
    stability: 0.45,
    similarityBoost: 0.75,
    style: 0.25,
    speed: 0.95,
    seed: 1101,
  },
  // A woman in her thirties: upbeat, practical, confident.
  mechanic: {
    voiceId: 'XrExE9yKIg1WjnnlVkGX',
    voiceName: 'Matilda',
    stability: 0.5,
    similarityBoost: 0.75,
    style: 0.2,
    speed: 1.0,
    seed: 1102,
  },
  // Relaxed, friendly, small town.
  fuelAttendant: {
    voiceId: 'bIHbv24MWmeRgasZH58o',
    voiceName: 'Will',
    stability: 0.5,
    similarityBoost: 0.75,
    style: 0.15,
    speed: 0.98,
    seed: 1103,
  },
  // An older man: precise, refined, soft spoken.
  curator: {
    voiceId: 'JBFqnCBsd6RMkjVDRZzb',
    voiceName: 'George',
    stability: 0.6,
    similarityBoost: 0.75,
    style: 0.1,
    speed: 0.95,
    seed: 1104,
  },
  // A cheerful seller: quick and inviting.
  streetVendor: {
    voiceId: 'FGY2WhTYpPnrIDTdsKH5',
    voiceName: 'Laura',
    stability: 0.4,
    similarityBoost: 0.75,
    style: 0.3,
    speed: 1.03,
    seed: 1105,
  },
  // A boy of ten to twelve: eager and energetic.
  kid: {
    voiceId: 'cgSgspJ2msm6clMCkdW9',
    voiceName: 'Jessica',
    stability: 0.35,
    similarityBoost: 0.7,
    style: 0.35,
    speed: 1.08,
    seed: 1106,
  },
  // An older angler: calm, slow, low and gentle.
  angler: {
    voiceId: 'pqHfZKP75CvOlQylNhV4',
    voiceName: 'Bill',
    stability: 0.6,
    similarityBoost: 0.75,
    style: 0.1,
    speed: 0.9,
    seed: 1107,
  },
};
