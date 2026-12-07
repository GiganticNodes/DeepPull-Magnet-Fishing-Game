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
import { useInteractAction, useVehicleAction } from '../interaction/use-interaction.ts';
import { CAB_LAYOUTS, toWorld } from './boarding.ts';
import { BOARD_REACH_METERS, nearestBodyPoint } from './board-reach.ts';
import { TOWN_PARKING } from './route.ts';

/**
 * F beside a parked vehicle gets in, through the real input path: the key goes through the
 * input core to the vehicle action, which uses the vehicle in reach (bug 19: agents' and the
 * developer's key did nothing beside the car; GTA V's split: F for vehicles, E for the rest).
 * The vehicle registers as `VehicleRig` does, and both targets are picked as `PlayerRig` picks
 * them each frame.
 */

const CAR = CAB_LAYOUTS[1];

function press(code: string, repeat = false): void {
  const event = new KeyboardEvent('keydown', { code, repeat });
  handleKeyDown(event, useSettingsStore.getState().bindings);
}

function pressF(repeat = false): void {
  press('KeyF', repeat);
}

function pressE(repeat = false): void {
  press('KeyE', repeat);
}

/** Picks both targets as `PlayerRig` does each frame. */
function pickTargets(player: { x: number; z: number; heading: number }): void {
  const interaction = useInteractionStore.getState();
  interaction.setFocused(pickInteractable(registeredInteractables(), player));
  interaction.setBoardable(pickInteractable(registeredInteractables(), player, 'vehicle'));
}

/** Registers the parked car's prompt for a player at `player` and focuses what it reaches. */
function standAt(player: { x: number; z: number; heading: number }, onInteract: () => void) {
  const position = nearestBodyPoint(CAR, TOWN_PARKING, player);
  const stop = registerInteractable({
    id: 'vehicle',
    position,
    radius: BOARD_REACH_METERS,
    anyFacing: true,
    key: 'vehicle',
    label: 'Drive',
    onInteract,
  });
  pickTargets(player);
  return stop;
}

function mountKeys() {
  return renderHook(() => {
    useInteractAction();
    useVehicleAction();
  });
}

describe('F beside the parked vehicle', () => {
  const stops: (() => void)[] = [];
  afterEach(() => {
    for (const stop of stops.splice(0)) stop();
    useInteractionStore.getState().setFocused(undefined);
    useInteractionStore.getState().setBoardable(undefined);
  });

  it('gets in from the driver door, facing any way, once per press', () => {
    useWorldStore.setState({ mode: 'onFoot', area: 0, focus: 'free' });
    const { unmount } = mountKeys();
    const door = toWorld(TOWN_PARKING, CAR.stand.x, CAR.stand.z);
    for (const heading of [TOWN_PARKING.heading, TOWN_PARKING.heading + Math.PI, 0.4, -2]) {
      const onInteract = vi.fn();
      stops.push(standAt({ ...door, heading }, onInteract));
      act(() => {
        pressF();
        // A held key repeats: it does not get in twice.
        pressF(true);
      });
      expect(onInteract).toHaveBeenCalledTimes(1);
      stops.pop()?.();
    }
    unmount();
  });

  it('gets in where the player walked up beside the car in Town, looking away', () => {
    useWorldStore.setState({ mode: 'onFoot', area: 0, focus: 'free' });
    const { unmount } = mountKeys();
    const onInteract = vi.fn();
    stops.push(standAt({ x: 6.38, z: 9.01, heading: -1.02 }, onInteract));
    act(() => {
      pressF();
    });
    expect(onInteract).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('never gets in on E', () => {
    useWorldStore.setState({ mode: 'onFoot', area: 0, focus: 'free' });
    const { unmount } = mountKeys();
    const door = toWorld(TOWN_PARKING, CAR.stand.x, CAR.stand.z);
    const onInteract = vi.fn();
    stops.push(standAt({ ...door, heading: TOWN_PARKING.heading }, onInteract));
    expect(useInteractionStore.getState().focused).toBeUndefined();
    act(() => {
      pressE();
    });
    expect(onInteract).not.toHaveBeenCalled();
    unmount();
  });

  it('talks to a character on E and gets in on F with the car parked beside it', () => {
    useWorldStore.setState({ mode: 'onFoot', area: 0, focus: 'free' });
    const { unmount } = mountKeys();
    const door = toWorld(TOWN_PARKING, CAR.stand.x, CAR.stand.z);
    // The merchant stands a step in front of the player, the car's side within reach behind.
    const player = { ...door, heading: TOWN_PARKING.heading };
    const ahead = { x: door.x + Math.sin(player.heading), z: door.z + Math.cos(player.heading) };
    const board = vi.fn();
    const talk = vi.fn();
    stops.push(
      registerInteractable({
        id: 'character:merchant',
        position: ahead,
        radius: 2.5,
        label: 'Merchant',
        onInteract: talk,
      }),
    );
    stops.push(standAt(player, board));
    expect(useInteractionStore.getState().focused?.id).toBe('character:merchant');
    expect(useInteractionStore.getState().boardable?.id).toBe('vehicle');
    act(() => {
      pressE();
    });
    expect(talk).toHaveBeenCalledTimes(1);
    expect(board).not.toHaveBeenCalled();
    act(() => {
      pressF();
    });
    expect(board).toHaveBeenCalledTimes(1);
    expect(talk).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('follows the vehicle key the player chose', () => {
    useWorldStore.setState({ mode: 'onFoot', area: 0, focus: 'free' });
    const saved = useSettingsStore.getState().bindings;
    useSettingsStore.getState().bind('vehicle', ['KeyG']);
    const { unmount } = mountKeys();
    const onInteract = vi.fn();
    stops.push(standAt({ x: 6.38, z: 9.01, heading: -1.02 }, onInteract));
    act(() => {
      pressF();
    });
    expect(onInteract).not.toHaveBeenCalled();
    act(() => {
      press('KeyG');
    });
    expect(onInteract).toHaveBeenCalledTimes(1);
    useSettingsStore.setState({ bindings: saved });
    unmount();
  });
});
