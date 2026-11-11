import { verifyMessage } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  addressWithoutJudge,
  holdJudgeWallet,
  parseJudgeFragment,
  reloadOnJudgeFragment,
  takeJudgeLink,
  type JudgePage,
} from './judge.ts';

// Account 2 of a Hardhat node: a key printed by every Hardhat install, worthless on any real
// network. It appears in tests only.
const KEY = '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a';
const ADDRESS = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const DIGITS = KEY.slice(2);
const ORDER = 'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141';

/** A page whose history records what replaced the address. */
function fakePage(hash: string, replaceState = vi.fn<History['replaceState']>()) {
  const page: JudgePage = {
    location: { pathname: '/play', search: '?season=showcase', hash },
    history: { state: { kept: true }, replaceState },
  };
  return { page, replaceState };
}

describe('parseJudgeFragment', () => {
  it('reads a judge key, with or without its prefix and in any letter case', () => {
    expect(parseJudgeFragment(`#judge=${KEY}`)).toEqual({ kind: 'key', privateKey: KEY, rest: '' });
    expect(parseJudgeFragment(`judge=${DIGITS}`)).toEqual({
      kind: 'key',
      privateKey: KEY,
      rest: '',
    });
    expect(parseJudgeFragment(`#judge=0X${DIGITS.toUpperCase()}`)).toEqual({
      kind: 'key',
      privateKey: KEY,
      rest: '',
    });
  });

  it('finds nothing in an address without a judge entry', () => {
    for (const hash of ['', '#', '#tab=map', '#section', '#judgement=1', `#key=${KEY}`]) {
      expect(parseJudgeFragment(hash)).toEqual({ kind: 'none' });
    }
  });

  it('refuses anything that is not one usable private key', () => {
    const malformed = [
      '#judge',
      '#judge=',
      `#judge=${KEY.slice(0, -1)}`,
      `#judge=${KEY}00`,
      `#judge=0x${'z'.repeat(64)}`,
      `#judge=0x${'0'.repeat(64)}`,
      `#judge=0x${ORDER}`,
      `#judge=0x${'f'.repeat(64)}`,
      `#judge=${KEY}&judge=${KEY}`,
      '#judge=%E0%A4%A',
      `#judge=%20${KEY}`,
    ];
    for (const hash of malformed) {
      expect(parseJudgeFragment(hash)).toEqual({ kind: 'invalid', rest: '' });
    }
  });

  it('accepts the largest private key below the group order', () => {
    const largest = `0x${ORDER.slice(0, -1)}0`;
    expect(parseJudgeFragment(`#judge=${largest}`)).toMatchObject({ kind: 'key' });
  });

  it('keeps the other fragment entries in their order and drops empty ones', () => {
    expect(parseJudgeFragment(`#judge=${KEY}&tab=map`)).toMatchObject({ rest: 'tab=map' });
    expect(parseJudgeFragment(`#tab=map&judge=${KEY}&x=1`)).toMatchObject({ rest: 'tab=map&x=1' });
    expect(parseJudgeFragment(`#tab=map&&Judge=${KEY}&`)).toMatchObject({
      kind: 'key',
      rest: 'tab=map',
    });
    expect(parseJudgeFragment('#journal&JUDGE=nope')).toEqual({ kind: 'invalid', rest: 'journal' });
  });
});

describe('reloadOnJudgeFragment', () => {
  function watchedPage() {
    let listener: (() => void) | undefined;
    const page = {
      location: { hash: '', reload: vi.fn() },
      addEventListener: (_type: 'hashchange', handler: () => void) => {
        listener = handler;
      },
    };
    reloadOnJudgeFragment(page);
    const change = (hash: string): void => {
      page.location.hash = hash;
      listener?.();
    };
    return { page, change };
  }

  it('reloads when a judge link is pasted into an open tab, so the start takes the key', () => {
    const { page, change } = watchedPage();
    change(`#judge=${KEY}`);
    expect(page.location.reload).toHaveBeenCalledTimes(1);
  });

  it('also reloads for a malformed judge entry, so the start removes it', () => {
    const { page, change } = watchedPage();
    change('#tab=x&judge=1234');
    expect(page.location.reload).toHaveBeenCalledTimes(1);
  });

  it('leaves other fragment changes alone', () => {
    const { page, change } = watchedPage();
    change('#tab=map');
    change('');
    expect(page.location.reload).not.toHaveBeenCalled();
  });
});

describe('addressWithoutJudge', () => {
  it('keeps the path and the query, and the rest of the fragment if any', () => {
    const location = { pathname: '/play', search: '?season=live' };
    expect(addressWithoutJudge(location, '')).toBe('/play?season=live');
    expect(addressWithoutJudge(location, 'tab=map')).toBe('/play?season=live#tab=map');
  });
});

describe('takeJudgeLink', () => {
  it('replaces the address without the key and holds the judge account', () => {
    const { page, replaceState } = fakePage(`#judge=${KEY}`);
    const link = takeJudgeLink(page);
    expect(replaceState).toHaveBeenCalledOnce();
    expect(replaceState).toHaveBeenCalledWith({ kept: true }, '', '/play?season=showcase');
    expect(link.kind).toBe('judge');
    if (link.kind !== 'judge') return;
    expect(link.wallet.address).toBe(ADDRESS);
    expect(link.wallet.account()?.address).toBe(ADDRESS);
  });

  it('keeps the other fragment entries in the address', () => {
    const { page, replaceState } = fakePage(`#tab=map&judge=${KEY}`);
    takeJudgeLink(page);
    expect(replaceState).toHaveBeenCalledWith({ kept: true }, '', '/play?season=showcase#tab=map');
  });

  it('leaves an address without a judge entry alone', () => {
    const { page, replaceState } = fakePage('#tab=map');
    expect(takeJudgeLink(page)).toEqual({ kind: 'none' });
    expect(replaceState).not.toHaveBeenCalled();
  });

  it('removes a malformed entry from the address and does not use it', () => {
    const { page, replaceState } = fakePage(`#judge=${KEY.slice(0, -2)}`);
    expect(takeJudgeLink(page)).toEqual({ kind: 'invalid' });
    expect(replaceState).toHaveBeenCalledWith({ kept: true }, '', '/play?season=showcase');
  });

  it('does not use a key that cannot be removed from the address', () => {
    const failing = vi.fn<History['replaceState']>(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    const { page } = fakePage(`#judge=${KEY}`, failing);
    expect(takeJudgeLink(page)).toEqual({ kind: 'invalid' });
  });
});

describe('a judge link in the browser', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('cleans the address bar without adding a history entry', () => {
    window.history.replaceState(null, '', `/play?season=live#judge=${KEY}`);
    const entries = window.history.length;
    const link = takeJudgeLink(window);
    expect(link.kind).toBe('judge');
    expect(window.location.href).not.toContain(DIGITS);
    expect(window.location.hash).toBe('');
    expect(`${window.location.pathname}${window.location.search}`).toBe('/play?season=live');
    expect(window.history.length).toBe(entries);
  });

  it('writes the key to no storage, no cookie, no log, and no request', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const cookie = vi.spyOn(document, 'cookie', 'set');
    const openDatabase = vi.fn();
    vi.stubGlobal('indexedDB', { open: openDatabase });
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level),
    );

    window.history.replaceState(null, '', `/play#judge=${KEY}`);
    const link = takeJudgeLink(window);
    if (link.kind !== 'judge') throw new Error('The judge link was not taken.');
    const account = link.wallet.account();
    if (account === undefined) throw new Error('The judge account is not held.');
    const signature = await account.signMessage({ message: 'Deep Pull' });
    expect(await verifyMessage({ address: ADDRESS, message: 'Deep Pull', signature })).toBe(true);

    expect(setItem).not.toHaveBeenCalled();
    expect(cookie).not.toHaveBeenCalled();
    expect(openDatabase).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    for (const log of logs) expect(log).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).toBe('');
  });

  it('takes the link when the capture module loads and hands it out once', async () => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    window.history.replaceState(null, '', `/play#tab=map&judge=${KEY}`);
    vi.resetModules();
    const { claimJudgeLink } = await import('./judge-capture.ts');
    expect(window.location.hash).toBe('#tab=map');

    const link = claimJudgeLink();
    expect(claimJudgeLink()).toEqual({ kind: 'none' });
    if (link.kind !== 'judge') throw new Error('The judge link was not taken.');
    expect(link.wallet.address).toBe(ADDRESS);

    // Leaving the judge wallet starts the page again, without the key.
    link.wallet.forget();
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe('holdJudgeWallet', () => {
  it('forgets the account once and tells its listeners once', () => {
    const wallet = holdJudgeWallet(privateKeyToAccount(KEY));
    const listener = vi.fn();
    wallet.onForget(listener);
    wallet.forget();
    wallet.forget();
    expect(listener).toHaveBeenCalledOnce();
    expect(wallet.account()).toBeUndefined();
    expect(wallet.address).toBe(ADDRESS);
  });

  it('never shows the key when the wallet or its account is printed', () => {
    const wallet = holdJudgeWallet(privateKeyToAccount(KEY));
    const printed = `${JSON.stringify(wallet)} ${JSON.stringify(wallet.account())}`;
    expect(printed.toLowerCase()).not.toContain(DIGITS);
  });
});
