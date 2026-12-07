import type * as FheClient from '@deeppull/fhe-client';
import {
  CAST_RESULT,
  entryWordValue,
  lakebedEntryByCode,
  packOutcomeWord,
} from '@deeppull/game-data';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EXHIBIT_STATE } from '../../chain/exhibit.ts';
import { catalogEntry } from '../../knowledge/museum.ts';
import type { OwnRecord } from '../../state/record-book.ts';
import { InventoryScreen } from './InventoryScreen.tsx';

/**
 * The developer's report: a bare "Register" beside a coin value read like listing the catch for
 * sale. The row button names the museum, one quiet line says what it does and that it is not a
 * sale, and the confirmation names the museum and the points before what becomes public.
 */

const WALLET = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const HANDLE = `0x${'00'.repeat(32)}` as const;
const WRENCH = 16;
const TIN_COIN_BOX = 49;

/** What the mocked hooks hand the inventory; each test sets its own. */
interface Fakes {
  records: OwnRecord[];
  phase: 'running' | 'ended';
  museum: { itemMask: bigint; contentMask: number; points: number; pointsReachedAt: bigint };
  /** The records whose registration was sent. */
  registered: bigint[];
}

const fakes = vi.hoisted((): Fakes => ({
  records: [],
  phase: 'running',
  museum: { itemMask: 0n, contentMask: 0, points: 0, pointsReachedAt: 0n },
  registered: [],
}));

vi.mock('@deeppull/fhe-client', async (importOriginal) => ({
  ...(await importOriginal<typeof FheClient>()),
  seasonPhase: () => fakes.phase,
}));
vi.mock('../../app/GameContext.tsx', () => ({ useGame: () => ({ instance: {} }) }));
vi.mock('../../app/PlayContext.tsx', () => ({
  usePlay: () => ({
    wallet: WALLET,
    profile: { magnetLevel: [1, 0, 0, 0], cargoEpoch: [0, 0, 0, 0], vehicleClass: 1 },
  }),
}));
vi.mock('../../chain/use-chain-now.ts', () => ({ useChainNow: () => 1_000 }));
vi.mock('../../chain/use-record-book.ts', () => ({
  useRecordBook: () => ({
    ready: true,
    failed: false,
    records: fakes.records,
    mapCount: 0n,
  }),
}));
vi.mock('../../chain/use-roster.ts', () => ({
  useRoster: () => ({ data: [{ player: WALLET, order: 0, museum: fakes.museum }] }),
}));
vi.mock('../../chain/ExhibitProvider.tsx', () => ({
  useExhibits: () => ({
    state: { phase: 'idle' },
    recordId: undefined,
    last: undefined,
    register: (recordId: bigint) => {
      fakes.registered.push(recordId);
    },
    resume: () => undefined,
  }),
}));
vi.mock('./use-container-opener.ts', () => ({
  useContainerOpener: () => ({ opening: undefined, state: { phase: 'idle' }, open: vi.fn() }),
}));
vi.mock('../../systems/container-reveal/reveal-veil.ts', () => ({
  useVeiledRecords: () => new Set<bigint>(),
  useOpeningVeiled: () => false,
}));
vi.mock('../hud/use-reveal-hold.ts', () => ({ useRevealHold: (value: unknown) => value }));

function record(id: bigint, code: number, overrides: Partial<OwnRecord> = {}): OwnRecord {
  const entry = lakebedEntryByCode(code);
  return {
    id,
    lakeId: 3,
    cell: 25,
    toolClass: 1,
    vehicleClass: 1,
    capacityGrams: 5_000,
    cargoEpoch: 0,
    timestamp: 1_000,
    opened: false,
    exhibitState: EXHIBIT_STATE.none,
    sold: false,
    result: CAST_RESULT.caught,
    hooked: true,
    outcome: packOutcomeWord({ code, grams: entry.grams, value: entryWordValue(entry) }),
    contentCode: 0,
    handles: { outcome: HANDLE, contentCode: HANDLE },
    ...overrides,
  };
}

const HINT = 'Museum shows a find to everyone for points. It is not a sale: you keep it.';
const WRENCH_NAME = catalogEntry(WRENCH).name;

function showInventory() {
  return render(<InventoryScreen open onClose={() => undefined} />);
}

beforeEach(() => {
  fakes.records = [];
  fakes.phase = 'running';
  fakes.museum = { itemMask: 0n, contentMask: 0, points: 0, pointsReachedAt: 0n };
  fakes.registered = [];
});

afterEach(() => {
  cleanup();
});

describe('the museum in the inventory', () => {
  it('names the museum on the row button and says it is not a sale', () => {
    fakes.records = [record(0n, WRENCH)];
    showInventory();
    const button = screen.getByRole('button', {
      name: `Register the ${WRENCH_NAME} at the museum`,
    });
    expect(button.textContent).toBe('Museum');
    expect(button.getAttribute('title')).toBe(`Register the ${WRENCH_NAME} at the museum`);
    expect(screen.queryByRole('button', { name: 'Register' })).toBeNull();
    expect(screen.getByText(HINT)).toBeTruthy();
  });

  it('confirms with the museum, the points, and what becomes public', () => {
    fakes.records = [record(0n, WRENCH)];
    showInventory();
    fireEvent.click(
      screen.getByRole('button', { name: `Register the ${WRENCH_NAME} at the museum` }),
    );
    const points = catalogEntry(WRENCH).points;
    const notice = screen.getByText((_content, element) =>
      element?.tagName === 'SPAN' && element.textContent.startsWith('Register the') ? true : false,
    );
    expect(notice.textContent).toBe(
      `Register the ${WRENCH_NAME} at the museum: +${points} museum ${points === 1 ? 'point' : 'points'}. ` +
        `Everybody will see that the ${WRENCH_NAME} came from City River, cell B3.`,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Register publicly' }));
    expect(fakes.registered).toEqual([0n]);
  });

  it('says when the collection holds the find already', () => {
    fakes.records = [record(0n, WRENCH)];
    fakes.museum = { ...fakes.museum, itemMask: 1n << BigInt(WRENCH) };
    showInventory();
    fireEvent.click(
      screen.getByRole('button', { name: `Register the ${WRENCH_NAME} at the museum` }),
    );
    expect(
      screen.getByText(/It is in your collection already: no new points\./u).textContent,
    ).toMatch(/^Register the .+ at the museum\. It is in your collection already/u);
  });

  it('keeps the hint while a registration is on its way', () => {
    fakes.records = [record(0n, WRENCH, { exhibitState: EXHIBIT_STATE.requested })];
    showInventory();
    expect(screen.getByText('Registering')).toBeTruthy();
    expect(screen.getByText(HINT)).toBeTruthy();
  });

  it('drops the hint when every find is on show already, and marks it in the museum', () => {
    fakes.records = [record(0n, WRENCH, { exhibitState: EXHIBIT_STATE.registered })];
    showInventory();
    const hold = screen.getByRole('region', { name: 'Starter car hold' });
    expect(within(hold).getByText('In museum')).toBeTruthy();
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it('drops the hint when only a closed container is held: it is opened first', () => {
    fakes.records = [record(0n, TIN_COIN_BOX)];
    showInventory();
    expect(screen.getByRole('button', { name: /^Open the / })).toBeTruthy();
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it('keeps the museum button and the hint after the season end', () => {
    fakes.phase = 'ended';
    fakes.records = [record(0n, WRENCH)];
    showInventory();
    expect(
      screen.getByRole('button', { name: `Register the ${WRENCH_NAME} at the museum` }),
    ).toBeTruthy();
    expect(screen.getByText(HINT)).toBeTruthy();
  });
});
