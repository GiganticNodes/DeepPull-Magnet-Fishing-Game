import { act, cleanup, render } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { usePlayerStore } from '../state/player-store.ts';
import { listenForInput, releaseAll } from '../systems/input/input.ts';
import {
  availablePanels,
  togglePanel,
  useOpenablePanels,
  usePanelShortcuts,
  type Whereabouts,
} from './panels.ts';

/**
 * Bug 162: M sometimes did not open the map while driving, and the map sometimes opened by
 * itself. Since ADR 0018 every drive out of an area starts a trip, and the map was hidden on the
 * road while M kept flipping the stored panel behind it. This harness wires the real keyboard
 * capture (window listeners), the panel keys, and the board's availability the way `GameBoard`
 * does, and plays the sequences that failed.
 */

const IN_TOWN: Whereabouts = { location: 0, onTheRoad: false, ended: false, standing: 0 };
const ON_THE_ROAD: Whereabouts = { location: 1, onTheRoad: true, ended: false, standing: 'road' };
const AT_THE_POND: Whereabouts = { location: 1, onTheRoad: false, ended: false, standing: 1 };

/** What the board shows: the stored panel when it can open there (`GameBoard`). */
function shownPanel(where: Whereabouts): string | undefined {
  const panel = usePlayerStore.getState().panel;
  return panel !== undefined && availablePanels(where).includes(panel) ? panel : undefined;
}

function Board({ where }: { readonly where: Whereabouts }) {
  useEffect(() => listenForInput({ window, document }), []);
  useOpenablePanels(availablePanels(where));
  usePanelShortcuts();
  return (
    <>
      <button type="button">Map</button>
      <input aria-label="Name" />
    </>
  );
}

/** One key press on `target` (the page by default), as the browser sends it. */
function press(code: string, target: EventTarget = document.body): void {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }));
    target.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true, cancelable: true }));
  });
}

beforeEach(() => {
  usePlayerStore.setState({ panel: undefined });
});

afterEach(() => {
  cleanup();
  releaseAll();
  usePlayerStore.setState({ panel: undefined });
});

describe('the map key (bug 162)', () => {
  it('opens and closes the map in Town, on the road, and after the arrival', () => {
    const view = render(<Board where={IN_TOWN} />);
    press('KeyM');
    expect(shownPanel(IN_TOWN)).toBe('map');
    press('KeyM');
    expect(shownPanel(IN_TOWN)).toBeUndefined();

    // The driver leaves Town: the departure trigger starts a trip.
    view.rerender(<Board where={ON_THE_ROAD} />);
    press('KeyM');
    expect(shownPanel(ON_THE_ROAD)).toBe('map');
    press('KeyM');
    expect(shownPanel(ON_THE_ROAD)).toBeUndefined();
    press('KeyM');
    expect(shownPanel(ON_THE_ROAD)).toBe('map');

    // The trip arrives with the map open: it stays as the player left it, and M closes it.
    view.rerender(<Board where={AT_THE_POND} />);
    expect(shownPanel(AT_THE_POND)).toBe('map');
    press('KeyM');
    expect(shownPanel(AT_THE_POND)).toBeUndefined();
    press('KeyM');
    expect(shownPanel(AT_THE_POND)).toBe('map');
  });

  it('never keeps a map the board hides, so none opens by itself on arrival', () => {
    // Three presses on the road used to store a map the road hid: it popped up on arrival.
    const ended: Whereabouts = { ...AT_THE_POND, ended: true };
    for (const where of [ON_THE_ROAD, ended]) {
      const view = render(<Board where={where} />);
      for (let presses = 0; presses < 3; presses += 1) {
        press('KeyM');
        expect(usePlayerStore.getState().panel).toBe(shownPanel(where));
      }
      press('KeyM');
      expect(usePlayerStore.getState().panel).toBeUndefined();
      view.rerender(<Board where={AT_THE_POND} />);
      expect(shownPanel(AT_THE_POND)).toBeUndefined();
      view.unmount();
    }
  });

  it('works after the map was closed by Escape, by its button, or by the minimap', () => {
    render(<Board where={ON_THE_ROAD} />);
    press('KeyM');
    press('Escape');
    expect(shownPanel(ON_THE_ROAD)).toBeUndefined();
    press('KeyM');
    expect(shownPanel(ON_THE_ROAD)).toBe('map');
    // The minimap and the dock button toggle the same panel the key does.
    act(() => {
      togglePanel('map');
    });
    expect(shownPanel(ON_THE_ROAD)).toBeUndefined();
    press('KeyM');
    expect(shownPanel(ON_THE_ROAD)).toBe('map');
  });

  it('plays whatever has the focus, except a text field', () => {
    const view = render(<Board where={IN_TOWN} />);
    const button = view.getByRole('button', { name: 'Map' });
    button.focus();
    press('KeyM', button);
    expect(shownPanel(IN_TOWN)).toBe('map');
    press('KeyM', button);
    expect(shownPanel(IN_TOWN)).toBeUndefined();

    const field = view.getByRole('textbox', { name: 'Name' });
    field.focus();
    press('KeyM', field);
    expect(shownPanel(IN_TOWN)).toBeUndefined();
  });

  it('closes the panel on screen and opens the map over a counter the road hides', () => {
    // The merchant was open in Town; a trip hides it on the road.
    usePlayerStore.getState().openPanel('merchant');
    render(<Board where={ON_THE_ROAD} />);
    expect(shownPanel(ON_THE_ROAD)).toBeUndefined();
    press('KeyM');
    expect(shownPanel(ON_THE_ROAD)).toBe('map');
  });

  it('leaves the store alone for a panel that cannot open where the player is', () => {
    render(<Board where={ON_THE_ROAD} />);
    act(() => {
      togglePanel('merchant');
    });
    expect(usePlayerStore.getState().panel).toBeUndefined();
    press('Tab');
    expect(shownPanel(ON_THE_ROAD)).toBe('inventory');
    act(() => {
      togglePanel('merchant');
    });
    expect(usePlayerStore.getState().panel).toBe('inventory');
  });
});
