import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useInputDeviceStore } from '../../state/input-device-store.ts';
import { useSettingsStore } from '../../state/settings-store.ts';
import { useWorldStore } from '../../state/world-store.ts';
import { useLeaveOfferStore } from '../../systems/driving/leave-offer.ts';
import { onAction } from '../../systems/input/input.ts';
import {
  pickInteractable,
  useInteractionStore,
  type Interactable,
} from '../../systems/interaction/registry.ts';
import { ActionPrompt } from './ActionPrompt.tsx';
import { VehiclePrompt } from './VehiclePrompt.tsx';

/**
 * GTA V's split of the keys: E talks to characters and uses counters and travel posts, F gets in
 * and out of the vehicle. With a car parked at the merchant, one E prompt (the merchant) and one
 * F prompt (Drive) show side by side, never two E prompts.
 */

const MERCHANT: Interactable = {
  id: 'character:merchant',
  position: { x: 0, z: 1 },
  radius: 3,
  label: 'Merchant',
  onInteract: () => undefined,
};

const POST: Interactable = {
  id: 'post:town',
  position: { x: 0, z: 2 },
  radius: 3,
  label: 'Travel',
  onInteract: () => undefined,
};

const CAR: Interactable = {
  id: 'vehicle',
  position: { x: 1.5, z: 0 },
  radius: 2.5,
  anyFacing: true,
  key: 'vehicle',
  label: 'Drive',
  onInteract: () => undefined,
};

const PLAYER = { x: 0, z: 0, heading: 0 };

function Prompts() {
  return (
    <div className="dp-prompts">
      <ActionPrompt />
      <VehiclePrompt />
    </div>
  );
}

/** The key caps on screen, in order. */
function caps(container: HTMLElement): string[] {
  return [...container.querySelectorAll('kbd')].map((cap) => cap.textContent);
}

/** Picks both targets as `PlayerRig` does each frame. */
function pick(candidates: readonly Interactable[]): void {
  const interaction = useInteractionStore.getState();
  interaction.setFocused(pickInteractable(candidates, PLAYER));
  interaction.setBoardable(pickInteractable(candidates, PLAYER, 'vehicle'));
}

beforeEach(() => {
  useWorldStore.setState({ mode: 'onFoot', area: 0, focus: 'free' });
  useInputDeviceStore.setState({ device: 'keyboard' });
});

afterEach(() => {
  cleanup();
  useInteractionStore.getState().setFocused(undefined);
  useInteractionStore.getState().setBoardable(undefined);
  useLeaveOfferStore.getState().setOffered(false);
  useInputDeviceStore.setState({ device: 'keyboard' });
});

describe('the E and F prompts', () => {
  it('shows one E prompt for the nearest character and an F prompt for the car beside it', () => {
    pick([POST, CAR, MERCHANT]);
    const { container } = render(<Prompts />);
    expect(caps(container)).toEqual(['E', 'F']);
    expect(screen.getByRole('button', { name: /Merchant/ }).textContent).toBe('EMerchant');
    expect(screen.getByRole('button', { name: /Drive/ }).textContent).toBe('FDrive');
    // Two separate buttons in the row, never one over the other.
    expect(container.querySelectorAll('.dp-prompts > .dp-prompt')).toHaveLength(2);
  });

  it('never offers the car on E, even when it is the only thing in reach', () => {
    pick([CAR]);
    const { container } = render(<Prompts />);
    expect(caps(container)).toEqual(['F']);
    expect(useInteractionStore.getState().focused).toBeUndefined();
  });

  it('shows only the E prompt where no vehicle is in reach', () => {
    pick([POST, MERCHANT]);
    const { container } = render(<Prompts />);
    expect(caps(container)).toEqual(['E']);
    expect(container.textContent).toBe('EMerchant');
  });

  it('offers "Get out" at the wheel once the vehicle stands still', () => {
    useWorldStore.setState({ mode: 'driving' });
    const { container, rerender } = render(<Prompts />);
    expect(container.textContent).toBe('');
    useLeaveOfferStore.getState().setOffered(true);
    rerender(<Prompts />);
    expect(container.textContent).toBe('FGet out');
  });

  it('shows the key the player bound and the pad button Y', () => {
    pick([CAR]);
    const saved = useSettingsStore.getState().bindings;
    useSettingsStore.getState().bind('vehicle', ['KeyG']);
    const { container, rerender } = render(<Prompts />);
    expect(container.textContent).toBe('GDrive');
    useInputDeviceStore.setState({ device: 'gamepad' });
    rerender(<Prompts />);
    expect(container.textContent).toBe('YDrive');
    useSettingsStore.setState({ bindings: saved });
  });

  it('fires the vehicle action on a tap', () => {
    pick([CAR]);
    const handler = vi.fn();
    const stop = onAction('vehicle', handler);
    render(<Prompts />);
    fireEvent.click(screen.getByRole('button', { name: /Drive/ }));
    expect(handler).toHaveBeenCalledTimes(1);
    stop();
  });
});
