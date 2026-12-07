import { useCallback } from 'react';

import { useWorldStore } from '../../state/world-store.ts';
import { useAction } from '../input/input.ts';
import { boardFocused, interactWithFocused, useInteractionStore } from './registry.ts';
import { currentSubtitle, useSubtitleStore } from './subtitles.ts';

/** True while the player walks: on foot in Town or at a lake, and not fishing. */
export function canWalkUp(): boolean {
  const { mode, area, focus } = useWorldStore.getState();
  return mode === 'onFoot' && area !== 'road' && focus !== 'fishing';
}

/**
 * The interact action of the input core (E, a gamepad button, or a tap on the prompt): it
 * dismisses the subtitle on screen first, and otherwise uses what the player faces. It never
 * gets in a vehicle: that is the vehicle key's (`useVehicleAction`). Mount it once.
 */
export function useInteractAction(): void {
  const interact = useCallback(() => {
    if (currentSubtitle() !== undefined) {
      useSubtitleStore.getState().advance();
      return;
    }
    if (canWalkUp()) interactWithFocused();
  }, []);
  useAction('interact', interact);
}

/**
 * The vehicle action on foot (F, a gamepad button, or a tap on its prompt): gets in the vehicle
 * in reach, as in GTA V, even while a character talks (the talk ends as the player gets in).
 * Getting out at the wheel is the vehicle's own (`VehicleRig`). Mount it once.
 */
export function useVehicleAction(): void {
  const board = useCallback(() => {
    if (canWalkUp()) boardFocused();
  }, []);
  useAction('vehicle', board);
}

/** The vehicle the vehicle key's prompt offers now, or undefined while it should stay hidden. */
export function useBoardTarget() {
  const boardable = useInteractionStore((state) => state.boardable);
  const walking = useWorldStore(
    (state) => state.mode === 'onFoot' && state.area !== 'road' && state.focus !== 'fishing',
  );
  return walking ? boardable : undefined;
}

/** The interactable the interact key's prompt offers now, or undefined while it should stay hidden. */
export function usePromptTarget() {
  const focused = useInteractionStore((state) => state.focused);
  const talking = useSubtitleStore((state) => state.queue.length > 0);
  const walking = useWorldStore(
    (state) => state.mode === 'onFoot' && state.area !== 'road' && state.focus !== 'fishing',
  );
  return walking && !talking ? focused : undefined;
}
