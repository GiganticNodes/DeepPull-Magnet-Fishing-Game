import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from './App.tsx';

/**
 * The first render of the client (bug 120): the page shows the game's first screen without
 * waiting for the Zama SDK, the relayer, the wallet, or the node. Here no request is ever
 * answered, and the real providers (wagmi, TanStack Query, the Zama SDK) still let the connect
 * screen render.
 */

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the start of the client', () => {
  it('renders the connect screen while the network and the SDK never answer', async () => {
    const fetch = vi.fn(() => new Promise<never>(() => undefined));
    vi.stubGlobal('fetch', fetch);
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Deep Pull' })).toBeTruthy();
    // The wallet offer depends on the network of the default season: the local test wallet on
    // the local node, the one "Connect wallet" plank of the wallet popup on Sepolia.
    expect(
      (await screen.findAllByText(/Use the local test wallet|Connect wallet/i)).length,
    ).toBeGreaterThan(0);
  });
});
