import type { GameNetwork } from '@deeppull/fhe-client';
import { createConfig, http } from 'wagmi';
import { injected, mock } from 'wagmi/connectors';

import { LOCAL_TEST_WALLET } from './config.ts';

/**
 * The wagmi config of the player's wallet. wagmi only carries what the wallet itself signs:
 * `register`, `setSession`, and the decryption permit. On a local node a test wallet is
 * offered first, so that the game can be played without a browser extension. It keeps its
 * connection in memory only, so a reload asks to connect it again.
 */
export function createWagmiConfig(network: GameNetwork) {
  const connectors =
    network.name === 'localhost'
      ? [mock({ accounts: [LOCAL_TEST_WALLET] }), injected()]
      : [injected()];
  return createConfig({
    chains: [network.chain],
    connectors,
    transports: { [network.chain.id]: http(network.chain.rpcUrls.default.http[0]) },
  });
}
