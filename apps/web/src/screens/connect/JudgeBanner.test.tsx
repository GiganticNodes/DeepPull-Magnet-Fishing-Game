import { gameNetwork } from '@deeppull/fhe-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { privateKeyToAccount } from 'viem/accounts';
import { afterEach, describe, expect, it } from 'vitest';
import { WagmiProvider, type Config } from 'wagmi';

import { holdJudgeWallet } from '../../app/judge.ts';
import { createWagmiConfig } from '../../app/wagmi.ts';
import { JudgeBanner } from './JudgeBanner.tsx';

// Account 2 of a Hardhat node: a key printed by every Hardhat install, worthless on any real
// network. It appears in tests only.
const KEY = '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a';

function renderBanner(config: Config) {
  return render(
    <WagmiProvider config={config}>
      <QueryClientProvider client={new QueryClient()}>
        <JudgeBanner />
      </QueryClientProvider>
    </WagmiProvider>,
  );
}

afterEach(() => {
  cleanup();
});

describe('JudgeBanner', () => {
  it('shows the judge wallet in one line, and leaving forgets the key', async () => {
    const wallet = holdJudgeWallet(privateKeyToAccount(KEY));
    renderBanner(createWagmiConfig(gameNetwork('localhost'), wallet));
    expect(screen.getByRole('status').textContent).toBe('Judge walletLeave');

    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    await waitFor(() => {
      expect(wallet.account()).toBeUndefined();
    });
  });

  it('shows nothing on a normal visit', () => {
    const { container } = renderBanner(createWagmiConfig(gameNetwork('localhost')));
    expect(container.textContent).toBe('');
  });
});
