import type { GameNetwork } from '@deeppull/fhe-client';
import { createConfig, http, type Config } from 'wagmi';
import { injected, mock } from 'wagmi/connectors';

import { LOCAL_TEST_WALLET } from './config.ts';
import type { JudgeWallet } from './judge.ts';
import { judgeConnector } from './judge-connector.ts';

/**
 * The wagmi config of the player's wallet. wagmi only carries what the wallet itself signs:
 * `register`, `setSession`, and the decryption permit. On a local node a test wallet is
 * offered first, so that the game can be played without a browser extension. It keeps its
 * connection in memory only, so a reload asks to connect it again.
 *
 * A judge link plays its judge wallet and nothing else: no other wallet is offered or
 * reconnected, and wagmi keeps nothing about the connection in browser storage, so the
 * judge tab leaves the remembered wallet of a normal visit as it was.
 *
 * @param network The network of the season instance.
 * @param judge The judge wallet of a judge link, if the page was opened with one.
 */
export function createWagmiConfig(network: GameNetwork, judge?: JudgeWallet): Config {
  const transport = http(network.chain.rpcUrls.default.http[0]);
  if (judge !== undefined) {
    return createConfig({
      chains: [network.chain],
      connectors: [judgeConnector({ wallet: judge, transport })],
      transports: { [network.chain.id]: transport },
      multiInjectedProviderDiscovery: false,
      storage: null,
    });
  }
  const connectors =
    network.name === 'localhost'
      ? [mock({ accounts: [LOCAL_TEST_WALLET] }), injected()]
      : [injected()];
  return createConfig({
    chains: [network.chain],
    connectors,
    transports: { [network.chain.id]: transport },
  });
}
