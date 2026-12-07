import { DETECTOR_LEVELS, MAGNET_LEVEL_PRICES, vehicleByClass } from '@deeppull/game-data';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { formatCoins } from '../../lib/format.ts';
import type { GearProfile } from '../../systems/gear.ts';
import { GearView, UpgradeFoot } from './GearView.tsx';

/** The Gear page of the inventory shows each piece of equipment at its level. */

const PROFILE: GearProfile = {
  vehicleClass: 2,
  magnetLevel: [2, 1, 0, 0],
  cargoLevel: [1, 1, 0, 0],
  cableLevel: 1,
  detectorLevel: 0,
  bombKit: false,
};

afterEach(() => {
  cleanup();
});

function shelf(view: ReturnType<typeof render>, title: string): HTMLElement {
  return view.getByRole('region', { name: title });
}

/** The text of every row of a shelf. */
function rows(view: ReturnType<typeof render>, title: string): string[] {
  return within(shelf(view, title))
    .getAllByRole('listitem')
    .map((row) => row.textContent);
}

describe('GearView', () => {
  it('lists the vehicles owned, marks the one in use, and offers the next one', () => {
    const view = render(<GearView profile={PROFILE} mapCount={2n} />);
    expect(rows(view, 'Vehicles')).toEqual([
      'Starter car',
      'PickupIn use',
      `${vehicleByClass(3).name}Next ${formatCoins(BigInt(vehicleByClass(3).price))}coins`,
    ]);
  });

  it('shows each magnet with its level, lift, and the next level price or Max', () => {
    const view = render(
      <GearView profile={{ ...PROFILE, magnetLevel: [3, 1, 0, 0] }} mapCount={0n} />,
    );
    const magnets = rows(view, 'Magnets');
    expect(magnets[0]).toBe('Rope magnet L3Lifts 5 kgMax');
    expect(magnets[1]).toBe(
      `Winch magnet L1Lifts 10 kgNext ${formatCoins(BigInt(MAGNET_LEVEL_PRICES[1][1]))}coins`,
    );
  });

  it('shows the cable reach, the holds, and the tools', () => {
    const view = render(<GearView profile={PROFILE} mapCount={3n} />);
    expect(rows(view, 'Cable')[0]).toMatch(/^Cable L13 cells, 9 mNext /);
    expect(rows(view, 'Cargo holds')).toHaveLength(2);
    expect(rows(view, 'Cargo holds')[0]).toMatch(/^Starter car hold L1Holds 15 kgNext /);
    const tools = rows(view, 'Tools');
    expect(tools[0]).toBe(
      `Metal detectorNoneNext ${formatCoins(BigInt(DETECTOR_LEVELS[0].price))}coins`,
    );
    expect(tools[1]).toMatch(/^Bomb Disposal KitNoneNext /);
    expect(tools[2]).toBe('Treasure maps3');
  });

  it('shows the owned detector and kit at their level', () => {
    const view = render(
      <GearView
        profile={{ ...PROFILE, detectorLevel: 3, bombKit: true, cableLevel: 3 }}
        mapCount={undefined}
      />,
    );
    const tools = rows(view, 'Tools');
    expect(tools[0]).toBe('Deep seeker L3Scans 5 x 5Max');
    expect(tools[1]).toBe('Bomb Disposal KitOwned');
    expect(tools[2]).toBe('Treasure mapsReading');
    expect(rows(view, 'Cable')[0]).toBe('Cable L316 cells, 48 mMax');
  });
});

describe('UpgradeFoot', () => {
  it('opens the Workshop in Town', () => {
    const onUpgrade = vi.fn();
    const view = render(<UpgradeFoot onUpgrade={onUpgrade} />);
    fireEvent.click(view.getByRole('button', { name: 'Upgrade at the Workshop' }));
    expect(onUpgrade).toHaveBeenCalledOnce();
  });

  it('says where the Workshop is anywhere else', () => {
    const view = render(<UpgradeFoot onUpgrade={undefined} />);
    expect(view.queryByRole('button')).toBeNull();
    expect(view.container.textContent).toBe('Upgrade at the Workshop in Town.');
  });
});
