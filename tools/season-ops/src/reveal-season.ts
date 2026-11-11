import { contractErrorName, createNodeDecryption } from '@deeppull/fhe-client/node';
import type { Address } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { signerFor, type Signer } from './accounts.ts';
import { REVEAL_USAGE, parseRevealOptions } from './options.ts';
import { runScript } from './output.ts';
import { runReveal, type RevealCall, type RevealChain } from './reveal-runner.ts';
import { isoTime, openSeason, type SeasonContext } from './season.ts';

/**
 * The season reveal of PRD 8.14 in one command, run again until it reports that it is complete:
 *
 *   pnpm --filter @deeppull/contracts reveal:showcase
 *   pnpm --filter @deeppull/contracts reveal:live
 *   pnpm --filter @deeppull/contracts reveal:local --season dev
 *
 * The wrappers fill the environment from the Hardhat keystore (docs/runbooks/season-reveal.md).
 * The script calls the same public functions as anybody and prints addresses, hashes, and
 * counts only.
 */

function revealChain(
  season: SeasonContext,
  signer: Signer,
): {
  readonly chain: RevealChain;
  readonly dispose: () => void;
} {
  const account = privateKeyToAccount(signer.privateKey);
  // The public decryption needs no permit, but the SDK is set up with the signing account.
  const decryption = createNodeDecryption({
    network: season.network,
    account,
    contract: season.game,
  });

  const send = async (call: RevealCall) => {
    switch (call.kind) {
      case 'revealScores':
        return season.send(await season.prepare(account, 'revealScores', []));
      case 'publishScores':
        return season.send(
          await season.prepare(account, 'publishScores', [
            call.abiEncodedCleartexts,
            call.decryptionProof,
          ]),
        );
      case 'revealRecords':
        return season.send(
          await season.prepare(account, 'revealRecords', [
            call.player,
            call.fromRecord,
            call.count,
          ]),
        );
    }
  };

  const chain: RevealChain = {
    readState: async () => {
      const [scoresRevealed, scoresPublished] = await season.read('revealState', []);
      return { scoresRevealed, scoresPublished };
    },
    readPlayers: async () => {
      const players = Number(await season.read('playerCount', []));
      const list: Address[] = [];
      for (let index = 0; index < players; index += 1) {
        list.push(await season.read('playerAt', [BigInt(index)]));
      }
      return list;
    },
    readRecordCount: (player) => season.read('recordCount', [player]),
    readRevealed: (player) => season.read('recordsRevealedOf', [player]),
    readEarningsHandle: (player) => season.read('lifetimeEarningsOf', [player]),
    prove: (handles) => decryption.provePublicValues(handles),
    send,
    confirm: async (hash) => {
      const receipt = await season.mined(hash);
      return { blockNumber: receipt.blockNumber, gasUsed: receipt.gasUsed };
    },
    errorName: contractErrorName,
  };
  return { chain, dispose: decryption.dispose };
}

let signer: Signer | undefined;

await runScript(
  async () => {
    const options = parseRevealOptions(process.argv.slice(2));
    signer = signerFor(options.network, options.localAccount);
    const season = await openSeason(options, signer);
    const sender = privateKeyToAccount(signer.privateKey).address;

    console.log(`Reveal of ${season.label}: game ${season.game}.`);
    const now = await season.chainTime();
    if (now < season.seasonEnd) {
      console.log(
        `The season ends at ${isoTime(season.seasonEnd)}; the chain is at ${isoTime(now)}. The reveal opens then.`,
      );
      return 1;
    }
    console.log(`The season ended at ${isoTime(season.seasonEnd)}. Sending from ${sender}.`);

    const { chain, dispose } = revealChain(season, signer);
    try {
      const outcome = await runReveal(
        chain,
        (line) => {
          console.log(line);
        },
        { maxSteps: options.maxSteps },
      );
      return outcome.complete || outcome.stopped ? 0 : 1;
    } finally {
      dispose();
    }
  },
  REVEAL_USAGE,
  () => [signer?.rpcUrl, signer?.privateKey],
);
