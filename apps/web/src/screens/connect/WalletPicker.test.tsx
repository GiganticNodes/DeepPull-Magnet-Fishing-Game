import { gameNetwork } from '@deeppull/fhe-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { privateKeyToAccount } from 'viem/accounts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WagmiProvider, type Config } from 'wagmi';

import { holdJudgeWallet } from '../../app/judge.ts';
import { createWagmiConfig } from '../../app/wagmi.ts';
import { METAMASK_DOWNLOAD_URL } from './wallet-choices.ts';
import { WalletPicker } from './WalletPicker.tsx';

/**
 * The wallet actions of the title screen with the real wagmi config: one "Connect wallet" plank,
 * and a dialog that lists the wallets the browser announced (EIP-6963), MetaMask and Rabby first.
 * The wallets here are fake EIP-1193 providers announced the way extensions announce themselves.
 */

// Account 2 of a Hardhat node: a key printed by every Hardhat install, worthless on any real
// network. It appears in tests only.
const KEY = '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a';
const ADDRESS = privateKeyToAccount(KEY).address;
const SEPOLIA = gameNetwork('sepolia');
const ICON = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E';

/** How a fake wallet answers the connection prompt. */
type Answer = 'accept' | 'decline' | 'hold';

interface FakeWallet {
  readonly rdns: string;
  readonly name: string;
  readonly icon?: string;
  readonly answer?: Answer;
}

interface Announced {
  readonly requests: Map<string, string[]>;
  /** Accepts the prompt of a wallet that holds it open. */
  readonly release: (rdns: string) => void;
}

const undo: (() => void)[] = [];

function rpcError(code: number, message: string): Error {
  return Object.assign(new Error(message), { code });
}

/**
 * A minimal EIP-1193 provider: it connects `ADDRESS` on Sepolia, or declines, or waits. Like a
 * wallet that never connected to the site, it shows no account until the player accepts.
 */
function fakeProvider(wallet: FakeWallet, requests: string[], held: Map<string, () => void>) {
  let granted = false;
  return {
    on: vi.fn(),
    removeListener: vi.fn(),
    request: vi.fn(async ({ method }: { readonly method: string }) => {
      requests.push(method);
      switch (method) {
        case 'wallet_requestPermissions': {
          if (wallet.answer === 'decline') throw rpcError(4001, 'User rejected the request.');
          if (wallet.answer === 'hold') {
            await new Promise<void>((resolve) => {
              held.set(wallet.rdns, resolve);
            });
          }
          granted = true;
          return [{ parentCapability: 'eth_accounts', caveats: [{ value: [ADDRESS] }] }];
        }
        case 'eth_accounts':
          return granted ? [ADDRESS] : [];
        case 'eth_requestAccounts':
          granted = true;
          return [ADDRESS];
        case 'eth_chainId':
          return `0x${SEPOLIA.chain.id.toString(16)}`;
        default:
          throw rpcError(4200, `Unsupported method ${method}.`);
      }
    }),
  };
}

/** Announces the wallets whenever the page asks for them, as installed extensions do. */
function announce(wallets: readonly FakeWallet[]): Announced {
  const requests = new Map<string, string[]>();
  const held = new Map<string, () => void>();
  const details = wallets.map((wallet) => {
    const calls: string[] = [];
    requests.set(wallet.rdns, calls);
    return Object.freeze({
      info: {
        uuid: `uuid-${wallet.rdns}`,
        name: wallet.name,
        icon: wallet.icon ?? ICON,
        rdns: wallet.rdns,
      },
      provider: fakeProvider(wallet, calls, held),
    });
  });
  const onRequest = () => {
    for (const detail of details) {
      window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
    }
  };
  window.addEventListener('eip6963:requestProvider', onRequest);
  undo.push(() => {
    window.removeEventListener('eip6963:requestProvider', onRequest);
  });
  return {
    requests,
    release: (rdns) => {
      held.get(rdns)?.();
    },
  };
}

/** A legacy `window.ethereum` without EIP-6963. */
function injectWindowEthereum() {
  Object.defineProperty(window, 'ethereum', {
    value: fakeProvider({ rdns: 'legacy', name: 'Legacy' }, [], new Map()),
    configurable: true,
  });
  undo.push(() => {
    Reflect.deleteProperty(window, 'ethereum');
  });
}

function renderPicker(config: Config) {
  return render(
    <WagmiProvider config={config}>
      <QueryClientProvider client={new QueryClient()}>
        <WalletPicker />
      </QueryClientProvider>
    </WagmiProvider>,
  );
}

function openPopup(): HTMLElement {
  const opener = screen.getByRole('button', { name: 'Connect wallet' });
  opener.focus();
  fireEvent.click(opener);
  return screen.getByRole('dialog', { name: 'Connect a wallet' });
}

/** The wallet rows of the dialog, by group label. */
function groups(dialog: HTMLElement): Record<string, string[]> {
  return Object.fromEntries(
    within(dialog)
      .queryAllByRole('region')
      .map((group) => [
        within(group).getByRole('heading').textContent,
        within(group)
          .getAllByRole('button')
          .map((row) => row.textContent),
      ]),
  );
}

const SEVERAL: readonly FakeWallet[] = [
  { rdns: 'app.phantom', name: 'Phantom' },
  { rdns: 'io.rabby', name: 'Rabby Wallet' },
  { rdns: 'app.keplr', name: 'Keplr', icon: 'https://example.invalid/keplr.png' },
  { rdns: 'io.metamask', name: 'MetaMask' },
];

afterEach(() => {
  cleanup();
  for (const step of undo.splice(0)) step();
  localStorage.clear();
});

describe('WalletPicker', () => {
  it('shows one connect plank however many wallets are installed', () => {
    announce(SEVERAL);
    renderPicker(createWagmiConfig(SEPOLIA));
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Connect wallet',
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('lists MetaMask and Rabby as recommended, then the other wallets', () => {
    announce(SEVERAL);
    renderPicker(createWagmiConfig(SEPOLIA));
    const dialog = openPopup();
    expect(groups(dialog)).toEqual({
      Recommended: ['MetaMask', 'Rabby Wallet'],
      'Other wallets': ['Phantom', 'Keplr'],
    });
    // The focus moves into the dialog.
    expect(dialog.contains(document.activeElement)).toBe(true);
    // A wallet's own data URI icon is drawn; anything else falls back to the wallet glyph.
    const metaMask = within(dialog).getByRole('button', { name: 'MetaMask' });
    expect(metaMask.querySelector('img')?.getAttribute('src')).toBe(ICON);
    const keplr = within(dialog).getByRole('button', { name: 'Keplr' });
    expect(keplr.querySelector('img')).toBeNull();
    expect(keplr.querySelector('svg')).not.toBeNull();
  });

  it('hides the generic browser wallet when wallets announced themselves', () => {
    injectWindowEthereum();
    announce([{ rdns: 'app.phantom', name: 'Phantom' }]);
    renderPicker(createWagmiConfig(SEPOLIA));
    expect(groups(openPopup())).toEqual({ 'Other wallets': ['Phantom'] });
  });

  it('offers the browser wallet when only window.ethereum is there', () => {
    injectWindowEthereum();
    renderPicker(createWagmiConfig(SEPOLIA));
    expect(groups(openPopup())).toEqual({ 'Other wallets': ['Browser wallet'] });
  });

  it('points to MetaMask when the browser has no wallet', () => {
    renderPicker(createWagmiConfig(SEPOLIA));
    const dialog = openPopup();
    expect(within(dialog).getByText(/No wallet found in this browser/)).toBeTruthy();
    const link = within(dialog).getByRole('link', { name: 'Install MetaMask' });
    expect(link.getAttribute('href')).toBe(METAMASK_DOWNLOAD_URL);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(within(dialog).queryAllByRole('region')).toEqual([]);
  });

  it('connects the wallet of the row, shows it waiting, and closes on success', async () => {
    const wallets = announce([
      { rdns: 'io.metamask', name: 'MetaMask' },
      { rdns: 'io.rabby', name: 'Rabby Wallet', answer: 'hold' },
    ]);
    const config = createWagmiConfig(SEPOLIA);
    renderPicker(config);
    const dialog = openPopup();
    const rabby = within(dialog).getByRole('button', { name: 'Rabby Wallet' });
    fireEvent.click(rabby);

    await waitFor(() => {
      expect(rabby.getAttribute('aria-busy')).toBe('true');
    });
    expect(within(dialog).getByRole('status').textContent).toBe('Confirm in Rabby Wallet.');
    // Still focusable while it waits, so Escape keeps working.
    expect((rabby as HTMLButtonElement).disabled).toBe(false);
    // Only the picked wallet was asked to connect (wagmi may read the others' accounts).
    expect(wallets.requests.get('io.rabby')).toContain('wallet_requestPermissions');
    expect(wallets.requests.get('io.metamask')).not.toContain('wallet_requestPermissions');
    expect(wallets.requests.get('io.metamask')).not.toContain('eth_requestAccounts');

    wallets.release('io.rabby');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(config.state.status).toBe('connected');
    const connection = [...config.state.connections.values()][0];
    expect(connection?.connector.id).toBe('io.rabby');
    expect(connection?.accounts).toEqual([ADDRESS]);
  });

  it('keeps the dialog open with the reason when the wallet declines', async () => {
    announce([
      { rdns: 'io.metamask', name: 'MetaMask', answer: 'decline' },
      { rdns: 'io.rabby', name: 'Rabby Wallet' },
    ]);
    const config = createWagmiConfig(SEPOLIA);
    renderPicker(config);
    const dialog = openPopup();
    fireEvent.click(within(dialog).getByRole('button', { name: 'MetaMask' }));

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'The wallet request was declined.',
    );
    expect(screen.getByRole('dialog', { name: 'Connect a wallet' })).toBe(dialog);
    expect(config.state.status).toBe('disconnected');

    // Another wallet can be picked right away.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rabby Wallet' }));
    await waitFor(() => {
      expect(config.state.status).toBe('connected');
    });
  });

  it('closes on Escape, forgets the error, and gives the focus back to the plank', async () => {
    announce([{ rdns: 'io.metamask', name: 'MetaMask', answer: 'decline' }]);
    renderPicker(createWagmiConfig(SEPOLIA));
    const dialog = openPopup();
    fireEvent.click(within(dialog).getByRole('button', { name: 'MetaMask' }));
    await within(dialog).findByRole('alert');

    fireEvent.keyDown(within(dialog).getByRole('button', { name: 'MetaMask' }), {
      key: 'Escape',
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Connect wallet' }));
  });

  it('keeps the local test wallet one click away on a local node', async () => {
    const config = createWagmiConfig(gameNetwork('localhost'));
    renderPicker(config);
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Connect wallet',
      'Use the local test wallet',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Use the local test wallet' }));
    await waitFor(() => {
      expect(config.state.status).toBe('connected');
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect([...config.state.connections.values()][0]?.connector.type).toBe('mock');
  });

  it('offers only the judge wallet on a judge link, without a popup', () => {
    announce(SEVERAL);
    const wallet = holdJudgeWallet(privateKeyToAccount(KEY));
    renderPicker(createWagmiConfig(SEPOLIA, wallet));
    expect(screen.queryByRole('button', { name: 'Connect wallet' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Use the judge wallet' })).toBeTruthy();
  });
});
