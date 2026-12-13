import { isJudgeConnector } from '../../app/judge-connector.ts';

/** What the wallet popup reads of a wagmi connector. */
export interface WalletConnectorLike {
  /** The EIP-6963 `rdns` of a discovered wallet (`io.metamask`), `injected` for the generic one. */
  readonly id: string;
  readonly name: string;
  readonly type: string;
  /** The EIP-6963 icon of a discovered wallet: a data URI. */
  readonly icon?: string | undefined;
}

/** One row of the wallet popup. */
export interface WalletOption<C extends WalletConnectorLike> {
  readonly connector: C;
  /** The name the row shows. */
  readonly name: string;
  /** The wallet's own icon when it is a safe image data URI; otherwise the row draws a glyph. */
  readonly icon: string | undefined;
}

/** The rows of the wallet popup, in the order they are shown. */
export interface WalletChoices<C extends WalletConnectorLike> {
  /** MetaMask, then Rabby, when they are installed. */
  readonly recommended: readonly WalletOption<C>[];
  /** Every other wallet found in the browser, in the order the browser announced them. */
  readonly others: readonly WalletOption<C>[];
}

/**
 * The wallets shown first, by EIP-6963 `rdns`: the ones known to handle Sepolia, the EIP-712
 * decryption permit, and the game's transactions.
 */
export const RECOMMENDED_WALLETS: readonly string[] = ['io.metamask', 'io.rabby'];

/** The id of wagmi's generic `injected()` connector, which has no EIP-6963 identity. */
export const GENERIC_INJECTED_ID = 'injected';

/** The name of the generic injected wallet, shown only when no wallet announced itself. */
export const GENERIC_WALLET_NAME = 'Browser wallet';

/** Where a player without any wallet can get one. */
export const METAMASK_DOWNLOAD_URL = 'https://metamask.io/download/';

/**
 * An icon the page may draw: a raster or SVG image as a data URI, as EIP-6963 requires. Some
 * wallets wrap the URI in whitespace (Phantom announces it between two line breaks), so it is
 * trimmed first.
 */
function safeIcon(icon: string | undefined): string | undefined {
  if (icon === undefined) return undefined;
  const trimmed = icon.trim();
  return /^data:image\/[a-z0-9.+-]+[;,]/i.test(trimmed) ? trimmed : undefined;
}

function option<C extends WalletConnectorLike>(connector: C, name?: string): WalletOption<C> {
  const shown = (name ?? connector.name).trim();
  return { connector, name: shown === '' ? 'Wallet' : shown, icon: safeIcon(connector.icon) };
}

/**
 * Sorts the browser wallets of the wagmi config into the rows of the wallet popup. The local test
 * wallet and a judge wallet are never rows: they have their own button. The generic `injected()`
 * connector is the same extension as one of the announced wallets whenever any wallet announced
 * itself, so it is shown only when none did and the page still has a provider
 * (`window.ethereum`), as "Browser wallet".
 *
 * @param connectors The connectors of the wagmi config, in its order.
 * @param hasInjectedProvider True when the page has a `window.ethereum` provider.
 */
export function walletChoices<C extends WalletConnectorLike>(
  connectors: readonly C[],
  hasInjectedProvider: boolean,
): WalletChoices<C> {
  const browser = connectors.filter(
    (connector) => connector.type !== 'mock' && !isJudgeConnector(connector),
  );
  const announced = browser.filter((connector) => connector.id !== GENERIC_INJECTED_ID);
  const recommended = RECOMMENDED_WALLETS.flatMap((rdns) => {
    const found = announced.find((connector) => connector.id === rdns);
    return found === undefined ? [] : [option(found)];
  });
  const others = announced
    .filter((connector) => !RECOMMENDED_WALLETS.includes(connector.id))
    .map((connector) => option(connector));
  if (announced.length > 0 || !hasInjectedProvider) return { recommended, others };
  const generic = browser.find((connector) => connector.id === GENERIC_INJECTED_ID);
  return {
    recommended,
    others: generic === undefined ? others : [option(generic, GENERIC_WALLET_NAME)],
  };
}

/** True when the page has an injected EIP-1193 provider (`window.ethereum`). */
export function pageHasInjectedProvider(): boolean {
  return typeof window !== 'undefined' && 'ethereum' in window && window.ethereum != null;
}
