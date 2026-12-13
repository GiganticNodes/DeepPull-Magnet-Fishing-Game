import { describe, expect, it } from 'vitest';

import { JUDGE_CONNECTOR_TYPE } from '../../app/judge-connector.ts';
import { walletChoices, type WalletConnectorLike } from './wallet-choices.ts';

const ICON = 'data:image/png;base64,iVBORw0KGgo=';

function wallet(id: string, name: string, icon?: string): WalletConnectorLike {
  return { id, name, type: 'injected', icon };
}

const GENERIC = wallet('injected', 'Injected');
const MOCK: WalletConnectorLike = { id: 'mock', name: 'Mock Connector', type: 'mock' };

function names(rows: readonly { readonly name: string }[]): string[] {
  return rows.map((row) => row.name);
}

describe('walletChoices', () => {
  it('puts MetaMask, then Rabby, first and keeps the announced order for the others', () => {
    const choices = walletChoices(
      [
        MOCK,
        GENERIC,
        wallet('app.phantom', 'Phantom'),
        wallet('io.rabby', 'Rabby Wallet'),
        wallet('com.coinbase.wallet', 'Coinbase Wallet'),
        wallet('io.metamask', 'MetaMask'),
      ],
      true,
    );
    expect(names(choices.recommended)).toEqual(['MetaMask', 'Rabby Wallet']);
    expect(names(choices.others)).toEqual(['Phantom', 'Coinbase Wallet']);
  });

  it('recommends by rdns only, never by a name a wallet gives itself', () => {
    const choices = walletChoices([GENERIC, wallet('com.example.fake', 'MetaMask')], true);
    expect(choices.recommended).toEqual([]);
    expect(names(choices.others)).toEqual(['MetaMask']);
  });

  it('shows the generic injected wallet only when no wallet announced itself', () => {
    expect(names(walletChoices([GENERIC], true).others)).toEqual(['Browser wallet']);
    expect(walletChoices([GENERIC], false)).toEqual({ recommended: [], others: [] });
    expect(names(walletChoices([GENERIC, wallet('app.keplr', 'Keplr')], true).others)).toEqual([
      'Keplr',
    ]);
  });

  it('never lists the local test wallet or a judge wallet', () => {
    const judge: WalletConnectorLike = { id: 'judge', name: 'Judge', type: JUDGE_CONNECTOR_TYPE };
    expect(walletChoices([MOCK, judge], true)).toEqual({ recommended: [], others: [] });
  });

  it('keeps only image data URI icons', () => {
    const choices = walletChoices(
      [
        wallet('io.metamask', 'MetaMask', ICON),
        wallet('a.remote', 'Remote', 'https://example.invalid/icon.png'),
        wallet('a.script', 'Script', 'javascript:alert(1)'),
        wallet('a.html', 'Html', 'data:text/html,<p>hi</p>'),
        wallet('a.blank', '  '),
      ],
      true,
    );
    expect(choices.recommended[0]?.icon).toBe(ICON);
    expect(choices.others.map((row) => row.icon)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(choices.others.at(-1)?.name).toBe('Wallet');
  });

  it('trims the whitespace a wallet wraps around its icon', () => {
    // Phantom announces its icon between two line breaks.
    const choices = walletChoices([wallet('app.phantom', 'Phantom', `\n${ICON}\n`)], true);
    expect(choices.others[0]?.icon).toBe(ICON);
  });
});
