import { gameNetwork } from '@deeppull/fhe-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { privateKeyToAccount } from 'viem/accounts';
import { afterEach, describe, expect, it } from 'vitest';
import { useConnection, WagmiProvider, type Config } from 'wagmi';
import { connect } from 'wagmi/actions';

import { holdJudgeWallet } from '../../app/judge.ts';
import { JUDGE_CONNECTOR_TYPE } from '../../app/judge-connector.ts';
import { createWagmiConfig } from '../../app/wagmi.ts';
import { WalletExit } from './WalletExit.tsx';

/**
 * "Use another wallet" on the steps before the game: it disconnects the real wagmi connection,
 * and the page shows the title screen again (`GameScreens` shows it while no wallet is
 * connected). The local test wallet connects again afterwards; a judge link offers no other
 * wallet, so the button is not there.
 */

// Account 2 of a Hardhat node: a key printed by every Hardhat install, worthless on any real
// network. It appears in tests only.
const KEY = '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a';

/** The branch of `GameScreens`: the title screen without a wallet, the step with one. */
function Screens() {
  const { address } = useConnection();
  return address === undefined ? <p>Title screen</p> : <WalletExit />;
}

function renderScreens(config: Config) {
  return render(
    <WagmiProvider config={config}>
      <QueryClientProvider client={new QueryClient()}>
        <Screens />
      </QueryClientProvider>
    </WagmiProvider>,
  );
}

/** The connector a player would press on the title screen. */
function connectorOfType(config: Config, type: string) {
  const connector = config.connectors.find((candidate) => candidate.type === type);
  if (connector === undefined) throw new Error(`No ${type} connector.`);
  return connector;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('WalletExit', () => {
  it('disconnects the local test wallet, goes back to the title, and the wallet connects again', async () => {
    const config = createWagmiConfig(gameNetwork('localhost'));
    const testWallet = connectorOfType(config, 'mock');
    await connect(config, { connector: testWallet });
    renderScreens(config);

    fireEvent.click(await screen.findByRole('button', { name: 'Use another wallet' }));
    expect(await screen.findByText('Title screen')).toBeTruthy();
    expect(config.state.connections.size).toBe(0);

    await act(async () => {
      await connect(config, { connector: testWallet });
    });
    expect(await screen.findByRole('button', { name: 'Use another wallet' })).toBeTruthy();
  });

  it('is disabled while the step holds it back', async () => {
    const config = createWagmiConfig(gameNetwork('localhost'));
    render(
      <WagmiProvider config={config}>
        <QueryClientProvider client={new QueryClient()}>
          <WalletExit disabled />
        </QueryClientProvider>
      </WagmiProvider>,
    );
    // The local test wallet is kept in memory only, so connect it once the provider has mounted.
    await act(async () => {
      await connect(config, { connector: connectorOfType(config, 'mock') });
    });
    const exit = screen.getByRole('button', { name: 'Use another wallet' });
    expect((exit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(exit);
    await act(async () => {
      await Promise.resolve();
    });
    expect(config.state.status).toBe('connected');
  });

  it('offers no other wallet on a judge link', async () => {
    const wallet = holdJudgeWallet(privateKeyToAccount(KEY));
    const config = createWagmiConfig(gameNetwork('localhost'), wallet);
    await connect(config, { connector: connectorOfType(config, JUDGE_CONNECTOR_TYPE) });
    const { container } = renderScreens(config);
    await waitFor(() => {
      expect(config.state.connections.size).toBe(1);
    });
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.textContent).toBe('');
    // The judge key is still held: only the judge banner's "Leave" forgets it.
    expect(wallet.account()).toBeDefined();
  });
});
