import { gameNetwork, type SeasonInstance } from '@deeppull/fhe-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { parseEther, type Hash } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Wagmi from 'wagmi';

import { SESSION_GAS_MONEY, SESSION_SETUP_GAS } from '../../app/config.ts';
import { GameContext, type Game } from '../../app/GameContext.tsx';
import { JUDGE_CONNECTOR_TYPE } from '../../app/judge-connector.ts';
import { createGameClient } from '../../chain/game-client.ts';
import { memorySessionKeyStore } from '../../chain/session-account.ts';
import { checkSessionFunds } from '../../chain/session-funds.ts';
import { formatEth } from '../../lib/eth.ts';
import { RegisterScreen } from './RegisterScreen.tsx';

/**
 * The "Join the season" step: a player who connected a wallet can always go back to the title
 * screen with "Use another wallet", with funds or without, except while the registration is on
 * its way. A judge link has no other wallet to offer. The "i" tile beside the cost explains why
 * it takes ETH, with the numbers the step shows.
 */

const WALLET = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const GAS_PRICE = 1_000_000_000n;

const INSTANCE: SeasonInstance = {
  season: 'dev',
  network: 'localhost',
  chainId: 31337,
  game: '0x8A791620dd6260079BF849Dc5567aDC3F2FdC318',
  seasonStart: 0,
  seasonEnd: 1,
  playerCap: 32,
  deployBlock: 0,
};

const fakes = vi.hoisted(() => ({
  balance: 0n,
  judge: false,
  disconnect: vi.fn(),
  writeContract: vi.fn<() => Promise<`0x${string}`>>(),
}));

vi.mock('wagmi', async (importOriginal) => ({
  ...(await importOriginal<typeof Wagmi>()),
  useBalance: () => ({ data: { value: fakes.balance }, isError: false }),
  useGasPrice: () => ({ data: 1_000_000_000n, isError: false }),
  useWriteContract: () => ({ mutateAsync: fakes.writeContract }),
  useDisconnect: () => ({ mutate: fakes.disconnect, isPending: false }),
  useConnectors: () =>
    fakes.judge ? [{ type: 'deepPullJudge' }] : [{ type: 'mock' }, { type: 'injected' }],
}));

/** A promise and the functions that settle it. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function renderStep(mode: 'register' | 'renew' = 'register') {
  const network = gameNetwork('localhost');
  const client = createGameClient(INSTANCE, network);
  const confirm = deferred<undefined>();
  vi.spyOn(client, 'chainTime').mockResolvedValue(1_000);
  vi.spyOn(client, 'confirm').mockReturnValue(confirm.promise);
  const game: Game = { instance: INSTANCE, network, client, sessionStore: memorySessionKeyStore() };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <GameContext value={game}>
        <RegisterScreen wallet={WALLET} mode={mode} />
      </GameContext>
    </QueryClientProvider>,
  );
  return { confirm };
}

function exitButton(): HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>('button', { name: 'Use another wallet' });
}

function startButton(): HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>('button', { name: 'Start fishing' });
}

/** Lets the promises of the step settle. */
async function settle() {
  for (let round = 0; round < 5; round += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

beforeEach(() => {
  fakes.balance = 0n;
  fakes.judge = false;
  fakes.disconnect.mockReset();
  fakes.writeContract.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('RegisterScreen', () => {
  it('offers "Use another wallet" to a wallet with no ETH, and it disconnects', () => {
    renderStep();
    expect(screen.getByText(/Send about .* ETH to this wallet/)).toBeTruthy();
    expect(startButton().disabled).toBe(true);
    expect(exitButton().disabled).toBe(false);

    fireEvent.click(exitButton());
    expect(fakes.disconnect).toHaveBeenCalledTimes(1);
  });

  it('offers it to a wallet with enough ETH too, when renewing as well', () => {
    fakes.balance = parseEther('10');
    renderStep('renew');
    expect(screen.getByRole('button', { name: 'Renew the session' })).toBeTruthy();
    expect(exitButton().disabled).toBe(false);
  });

  it('holds it back while the registration waits for the wallet and for the chain', async () => {
    fakes.balance = parseEther('10');
    const signed = deferred<Hash>();
    fakes.writeContract.mockReturnValue(signed.promise);
    const { confirm } = renderStep();
    expect(startButton().disabled).toBe(false);

    fireEvent.click(startButton());
    await settle();
    expect(screen.getByText('Waiting for your wallet')).toBeTruthy();
    expect(exitButton().disabled).toBe(true);
    fireEvent.click(exitButton());
    expect(fakes.disconnect).not.toHaveBeenCalled();

    signed.resolve(`0x${'ab'.repeat(32)}`);
    await settle();
    expect(screen.getByText('Waiting for the transaction')).toBeTruthy();
    expect(exitButton().disabled).toBe(true);

    confirm.resolve(undefined);
    await settle();
    expect(screen.queryByText('Waiting for the transaction')).toBeNull();
    expect(exitButton().disabled).toBe(false);
  });

  it('gives the way out back after a registration that failed', async () => {
    fakes.balance = parseEther('10');
    fakes.writeContract.mockRejectedValue(new Error('User rejected the request.'));
    renderStep();
    fireEvent.click(startButton());
    await settle();
    expect(exitButton().disabled).toBe(false);
  });

  it('shows no other wallet on a judge link: the judge banner leaves', () => {
    fakes.judge = true;
    // The fake connector list above must carry the real type of the judge connector.
    expect(JUDGE_CONNECTOR_TYPE).toBe('deepPullJudge');
    renderStep();
    expect(screen.queryByRole('button', { name: 'Use another wallet' })).toBeNull();
    expect(startButton()).toBeTruthy();
  });

  it('explains why it takes ETH in a dialog, with the numbers of the step', () => {
    renderStep();
    const info = screen.getByRole('button', { name: 'Why do I need ETH?' });
    expect(info.getAttribute('aria-haspopup')).toBe('dialog');
    fireEvent.click(info);

    const dialog = screen.getByRole('dialog', { name: 'Why ETH' });
    const check = checkSessionFunds({
      balance: 0n,
      gasMoney: SESSION_GAS_MONEY.localhost,
      gasBudget: SESSION_SETUP_GAS.register,
      gasPrice: GAS_PRICE,
    });
    const text = dialog.textContent;
    expect(text).toContain('Your wallet signs once to join.');
    expect(text).toContain(`sends ${formatEth(SESSION_GAS_MONEY.localhost)} ETH of gas money`);
    expect(text).toContain(`In all, about ${formatEth(check.needed, 'up')} ETH`);
    expect(text).toContain(`about ${formatEth(check.gasCost, 'up')} ETH for the fee`);
    expect(text).toContain('Settings sends it back to your wallet');
    expect(text).not.toContain('—');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(info);
  });

  it('closes the explanation with Escape too', () => {
    renderStep();
    const info = screen.getByRole('button', { name: 'Why do I need ETH?' });
    fireEvent.click(info);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(info);
  });
});
