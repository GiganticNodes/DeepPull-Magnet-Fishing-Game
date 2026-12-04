import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useSettingsStore } from '../../state/settings-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { handleKeyDown } from '../input/input.ts';
import {
  pickInteractable,
  registerInteractable,
  registeredInteractables,
  useInteractionStore,
} from '../interaction/registry.ts';
import { useInteractAction } from '../interaction/use-interaction.ts';
import { CAB_LAYOUTS, toWorld } from './boarding.ts';
import { BOARD_REACH_METERS, nearestBodyPoint } from './board-reach.ts';
import { TOWN_PARKING } from './route.ts';

/**
 * E beside a parked vehicle gets in, through the real input path: the key goes through the
 * input core to the interact action, which uses what the player faces (bug 19: agents' and
 * the developer's E did nothing beside the car). The vehicle registers as `VehicleRig` does,
 * and the focus is picked as `PlayerRig` picks it each frame.
 */

const CAR = CAB_LAYOUTS[1];

function pressE(repeat = false): void {
  const event = new KeyboardEvent('keydown', { code: 'KeyE', key: 'e', repeat });
  handleKeyDown(event, useSettingsStore.getState().bindings);
}

/** Registers the parked car's prompt for a player at `player` and focuses what it reaches. */
function standAt(player: { x: number; z: number; heading: number }, onInteract: () => void) {
  const position = nearestBodyPoint(CAR, TOWN_PARKING, player);
  const stop = registerInteractable({
    id: 'vehicle',
    position,
    radius: BOARD_REACH_METERS,
    anyFacing: true,
    label: 'Drive',
    onInteract,
  });
  useInteractionStore.getState().setFocused(pickInteractable(registeredInteractables(), player));
  return stop;
}

describe('E beside the parked vehicle', () => {
  const stops: (() => void)[] = [];
  afterEach(() => {
    for (const stop of stops.splice(0)) stop();
    useInteractionStore.getState().setFocused(undefined);
  });

  it('gets in from the driver door, facing any way, once per press', () => {
    useWorldStore.setState({ mode: 'onFoot', area: 0, focus: 'free' });
    const { unmount } = renderHook(() => {
      useInteractAction();
    });
    const door = toWorld(TOWN_PARKING, CAR.stand.x, CAR.stand.z);
    for (const heading of [TOWN_PARKING.heading, TOWN_PARKING.heading + Math.PI, 0.4, -2]) {
      const onInteract = vi.fn();
      stops.push(standAt({ ...door, heading }, onInteract));
      act(() => {
        pressE();
        // A held key repeats: it does not get in twice.
        pressE(true);
      });
      expect(onInteract).toHaveBeenCalledTimes(1);
      stops.pop()?.();
    }
    unmount();
  });

  it('gets in where the player walked up beside the car in Town, looking away', () => {
    useWorldStore.setState({ mode: 'onFoot', area: 0, focus: 'free' });
    const { unmount } = renderHook(() => {
      useInteractAction();
    });
    const onInteract = vi.fn();
    stops.push(standAt({ x: 6.38, z: 9.01, heading: -1.02 }, onInteract));
    act(() => {
      pressE();
    });
    expect(onInteract).toHaveBeenCalledTimes(1);
    unmount();
  });
});
