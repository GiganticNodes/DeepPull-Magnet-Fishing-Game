import type { CharacterId } from '@deeppull/game-data';
import { create } from 'zustand';

import type { Place } from '../world-layout.ts';

/**
 * Who the player talks to. A character in the world asks for a talk when the player uses it;
 * the dialogue layer answers the request with a line and opens the character's counter. The
 * character and the camera read `partner` in their frame loops (`getState()`), to turn to the
 * player, gesture, and frame the counter.
 */

/** The player leaves a conversation by walking this far from the character, in meters. */
export const LEAVE_TALK_METERS = 7;

export interface TalkPartner {
  readonly id: CharacterId;
  readonly position: Place;
  /** When the talk began, in milliseconds of `performance.now()`. */
  readonly since: number;
}

export interface TalkRequest {
  readonly id: CharacterId;
  /** Rises with every request, so that the same character asked twice is two requests. */
  readonly serial: number;
}

interface ConversationState {
  readonly partner: TalkPartner | undefined;
  /** The latest request. The dialogue layer answers each serial once. */
  readonly request: TalkRequest | undefined;
  /** Starts a talk with a character standing at `position`. */
  readonly talkTo: (id: CharacterId, position: Place, now: number) => void;
  /** Ends the talk, for example when the player walks away. */
  readonly endTalk: () => void;
}

export const useConversationStore = create<ConversationState>()((set, get) => ({
  partner: undefined,
  request: undefined,
  talkTo(id, position, now) {
    set({
      partner: { id, position, since: now },
      request: { id, serial: (get().request?.serial ?? 0) + 1 },
    });
  },
  endTalk() {
    if (get().partner !== undefined) set({ partner: undefined });
  },
}));
