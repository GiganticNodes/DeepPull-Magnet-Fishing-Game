import type { NetworkName } from '@deeppull/fhe-client/node';
import { concat, isHex, keccak256, toHex, type Hex } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';

/**
 * Where the scripts get their RPC endpoint and their signing key. On Sepolia both come from the
 * environment, which the wrapper scripts of `@deeppull/contracts` fill from the Hardhat keystore
 * (`tasks/season-ops.ts`). Nothing in this module prints, logs, or returns them in an error.
 */

/** The RPC endpoint of Sepolia, a Hardhat configuration variable. */
export const RPC_URL_VARIABLE = 'SEPOLIA_RPC_URL';

/**
 * The key of the season operations wallet, a Hardhat configuration variable. It pays for the
 * reveal and plays the smoke test. It is never the deployer key, which is used for deployment
 * and pause only (CLAUDE.md section 14).
 */
export const PRIVATE_KEY_VARIABLE = 'SEASON_OPS_PRIVATE_KEY';

/** The address of the local node, set by the wrapper scripts; empty means the SDK preset. */
export const LOCAL_RPC_URL_VARIABLE = 'LOCAL_RPC_URL';

/**
 * The mnemonic of the Hardhat test accounts. It is public: these accounts hold value on a local
 * node only, and the scripts refuse to use them anywhere else.
 */
export const HARDHAT_TEST_MNEMONIC = 'test test test test test test test test test test test junk';

/** What a script signs with and where it sends. */
export interface Signer {
  /** The RPC endpoint, or undefined for the endpoint of the network preset. */
  readonly rpcUrl: string | undefined;
  readonly privateKey: Hex;
}

const PRIVATE_KEY = /^0x[0-9a-fA-F]{64}$/;

/** A key from the environment, with or without its 0x prefix. The error never repeats the value. */
export function parsePrivateKey(raw: string, variable: string): Hex {
  const value = raw.trim();
  const prefixed = value.startsWith('0x') ? value : `0x${value}`;
  if (!PRIVATE_KEY.test(prefixed) || !isHex(prefixed) || BigInt(prefixed) === 0n) {
    throw new Error(`${variable} is not a 32 byte private key.`);
  }
  return prefixed;
}

/**
 * The signer of a script.
 *
 * @param network The network of the season.
 * @param localAccount On the local node: the index of the Hardhat test account.
 * @param environment The environment the wrapper filled.
 */
export function signerFor(
  network: NetworkName,
  localAccount: number,
  environment: NodeJS.ProcessEnv = process.env,
): Signer {
  if (network === 'localhost') {
    const hdKey = mnemonicToAccount(HARDHAT_TEST_MNEMONIC, {
      addressIndex: localAccount,
    }).getHdKey();
    if (hdKey.privateKey === null) throw new Error('The test account has no private key.');
    const rpcUrl = environment[LOCAL_RPC_URL_VARIABLE]?.trim();
    return {
      rpcUrl: rpcUrl === undefined || rpcUrl === '' ? undefined : rpcUrl,
      privateKey: toHex(hdKey.privateKey),
    };
  }

  const wrapperHint =
    'Run the script through its wrapper, for example: pnpm --filter @deeppull/contracts reveal:live';
  const rpcUrl = environment[RPC_URL_VARIABLE]?.trim();
  if (rpcUrl === undefined || rpcUrl === '') {
    throw new Error(`${RPC_URL_VARIABLE} is not set. ${wrapperHint}`);
  }
  const rawKey = environment[PRIVATE_KEY_VARIABLE];
  if (rawKey === undefined || rawKey.trim() === '') {
    throw new Error(`${PRIVATE_KEY_VARIABLE} is not set. ${wrapperHint}`);
  }
  return { rpcUrl, privateKey: parsePrivateKey(rawKey, PRIVATE_KEY_VARIABLE) };
}

/** Separates the session key of the smoke test from any other key derived from the same wallet. */
const SMOKE_SESSION_DOMAIN = 'Deep Pull season-ops smoke session key, version 1';

/**
 * The session key the smoke test plays with. It is derived from the wallet key, so a run that
 * stopped halfway finds its session key, and its gas money, again. Nobody without the wallet
 * key can derive it.
 *
 * @param walletKey The private key of the wallet.
 */
export function smokeSessionKey(walletKey: Hex): Hex {
  return keccak256(concat([walletKey, toHex(SMOKE_SESSION_DOMAIN)]));
}
