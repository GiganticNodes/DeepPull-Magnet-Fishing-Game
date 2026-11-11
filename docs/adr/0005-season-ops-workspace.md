# 0005: A `tools/season-ops` workspace for the scripts that decrypt

- Status: accepted
- Date: 2026-11-11

## Context

Two season operations decrypt outside the browser:

- The **season reveal** (PRD 8.14, CLAUDE.md section 16) publishes the final scores with one KMS proof of the lifetime earnings, so it needs the public decryption of the Zama SDK.
- The **Sepolia smoke test** (PRD 12.9 and 21) measures the cast cycle including the user decryption of the result, and finalizes a two step purchase with the KMS proof of its success flag.

Decryption outside the browser lives in `@deeppull/fhe-client/node` (plan "Season Operations", task 1). `CLAUDE.md` section 4 names the commands `reveal:showcase` and `test:sepolia` of `@deeppull/contracts`, and the plan puts season scripts in `packages/contracts/tasks/`. They cannot live there: `@deeppull/fhe-client` depends on `@deeppull/contracts`, whose compiled ABI and deployment files its codegen reads. If the contracts package imported the client package, the workspace graph would have a cycle, which Turborepo refuses, and the contracts build would wait for bindings that are generated from it.

No other workspace fits. `@deeppull/fhe-client` is a library shared with the browser and must not carry command line scripts or write files into another package. `tools/economy-sim` simulates the economy offline and has no chain access. `tools/demo-bot` (`CLAUDE.md` section 2.1) plays wallets towards a target stage; the reveal and the measurements are operations of a season, not of a player, and the demo bot is built in parallel.

## Decision

A new private workspace `tools/season-ops` (`@deeppull/season-ops`) holds the scripts that decrypt:

- `src/reveal-season.ts`: the resumable reveal. It reads `revealState`, every registered player, `recordCount`, and `recordsRevealedOf`, plans only the missing steps, and sends them. The planner is pure and lives in `@deeppull/fhe-client` (`season-reveal.ts`), because the Season screen of the client runs the same steps; both import it from there.
- `src/sepolia-smoke.ts`: the smoke test with its measurements, written to `packages/contracts/SEPOLIA.md` on Sepolia and only printed on the local node.

It depends on `@deeppull/fhe-client`, `@deeppull/game-data`, and `@deeppull/contracts` (to find `SEPOLIA.md`), and on `viem` at the version of the lockfile. It adds no external package. Its scripts run on Node 24 type stripping like the other tools, on PowerShell and POSIX shells.

The commands of `CLAUDE.md` section 4 stay in `@deeppull/contracts` as thin wrappers (`tasks/season-ops.ts`): `reveal:showcase`, `reveal:live`, and `test:sepolia`, plus the rehearsals `reveal:local` and `smoke:local`. A wrapper runs the script with `pnpm --filter @deeppull/season-ops run <script>`, a process call and not a package dependency, so the graph stays acyclic. Season deployment needs no decryption and stays in the contracts package.

**Secrets keep one store.** The wrapper resolves the Hardhat configuration variables the way Hardhat does, an environment variable first and then the encrypted keystore: `SEPOLIA_RPC_URL` from the `sepolia` network of `hardhat.config.ts`, and `SEASON_OPS_PRIVATE_KEY` through the `configurationVariables.fetchValue` hook chain of Hardhat 3, which the keystore plugin handles. It passes both to the script in its environment only: never as arguments, which the wrapper limits to names, addresses, numbers, and flags; never in a file; never in a log. The scripts print addresses, hashes, and counts, and blank out the RPC endpoint and the keys in every error they print. No `.env` file is needed.

**The operations wallet is not the deployer.** `CLAUDE.md` section 14 reserves the deployer key (`SEPOLIA_PRIVATE_KEY`) for deployment and pause. The reveal and the smoke test call public functions that anybody may call, so they sign with a separate funded wallet, `SEASON_OPS_PRIVATE_KEY`, kept in the same keystore. The smoke test plays with a session key derived from that wallet key, so a run that stopped halfway finds its session key and gas money again.

## Consequences

- The command names of `CLAUDE.md` section 4 work as documented, and the workspace graph keeps the order of section 2.5: `@deeppull/season-ops` builds after `@deeppull/fhe-client`.
- A season must be recorded in the bindings before a script can name it: deploy, then `pnpm build` (CLAUDE.md section 16). The scripts refuse stale bindings, and also accept `--game <address>` for a season that is not recorded, such as a short smoke season.
- The developer stores one more keystore variable, `SEASON_OPS_PRIVATE_KEY`, and funds that wallet with Sepolia ETH.
- The smoke test never plays the `live` or `showcase` season; it runs on a short season deployed for it (`docs/runbooks/sepolia-smoke.md`).
