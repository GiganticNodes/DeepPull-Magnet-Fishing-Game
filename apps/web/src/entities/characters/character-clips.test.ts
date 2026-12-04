import { describe, expect, it } from 'vitest';

import {
  GREET_RESET_METERS,
  GREET_SECONDS,
  NO_GREETING,
  TALK_SECONDS,
  characterClip,
  nextGreeting,
} from './character-clips.ts';

const IDLE_SCALE = { clip: 'idle' } as const;

describe('character clips', () => {
  it('idles by default', () => {
    expect(characterClip({ talkingFor: undefined, greeting: false, weigh: IDLE_SCALE })).toEqual({
      clip: 'idle',
    });
  });

  it('talks for one loop after the player spoke to it', () => {
    expect(characterClip({ talkingFor: 0.5, greeting: false, weigh: IDLE_SCALE }).clip).toBe(
      'talk',
    );
    expect(
      characterClip({ talkingFor: TALK_SECONDS + 0.1, greeting: false, weigh: IDLE_SCALE }).clip,
    ).toBe('idle');
  });

  it('greets with its talk clip', () => {
    expect(characterClip({ talkingFor: undefined, greeting: true, weigh: IDLE_SCALE }).clip).toBe(
      'talk',
    );
  });

  it('weighs in step with the scale before anything else', () => {
    expect(
      characterClip({ talkingFor: 1, greeting: true, weigh: { clip: 'weigh', time: 1.5 } }),
    ).toEqual({ clip: 'weigh', time: 1.5 });
  });
});

describe('greeting', () => {
  it('greets a player who walks up, once per approach', () => {
    let greeting = nextGreeting(NO_GREETING, 20, 0, 8);
    expect(greeting.greeted).toBe(false);
    greeting = nextGreeting(greeting, 7, 10, 8);
    expect(greeting).toEqual({ until: 10 + GREET_SECONDS, greeted: true });
    // Standing near, or stepping back a little, does not greet again.
    greeting = nextGreeting(greeting, 9, 20, 8);
    greeting = nextGreeting(greeting, 6, 21, 8);
    expect(greeting.until).toBe(10 + GREET_SECONDS);
    // Leaving and coming back does.
    greeting = nextGreeting(greeting, GREET_RESET_METERS + 1, 30, 8);
    expect(greeting.greeted).toBe(false);
    greeting = nextGreeting(greeting, 5, 40, 8);
    expect(greeting.until).toBe(40 + GREET_SECONDS);
  });

  it('never greets a player who is not on foot', () => {
    expect(nextGreeting(NO_GREETING, Infinity, 0, 8)).toBe(NO_GREETING);
  });
});
