# Runbook: smoke test and measurements on Sepolia

The smoke test plays the core loop on Sepolia with one funded wallet and measures what the mock cannot (PRD 12.9 and 21, items 1, 2, and 5):

- register with a session key, travel to Village Pond, cast with the rope until every result of PRD 8.4 has appeared or the cast budget is spent, open one cast record, drive back, sell, and buy with the two step purchase. The session key sends every gameplay move, like the client;
- gas per function, against the per transaction cap of 16,777,216 gas, with the cost at the gas price paid;
- the cast cycle: send (estimate, sign, submit), mine, and decrypt the result and the outcome word;
- the HCU limits in force, including the per block limit, read from the `HCULimit` contract of the protocol.

It writes `packages/contracts/SEPOLIA.md`. On the local node the same flow runs and prints the report without writing it, so a rehearsal never overwrites the Sepolia results.

The smoke test never plays the `live` or `showcase` season (it refuses both): it would take a place and leave a player there. It plays a short season deployed for it.

Every command runs from the repository root in PowerShell. The `pnpm` commands work the same in a POSIX shell; the steps that set variables with `$env:` or call `Invoke-RestMethod` need their POSIX form there (`NAME=value pnpm ...`, `curl`).

## Once per machine

Store `SEPOLIA_RPC_URL` and `SEASON_OPS_PRIVATE_KEY` in the Hardhat keystore as described in `docs/runbooks/season-reveal.md`. The season operations wallet plays the smoke test; it is never the deployer key. The deployer key (`SEPOLIA_PRIVATE_KEY`) deploys the smoke season.

Fund the operations wallet. The test registers with gas money for four transactions at the gas cap and tops the session key up by the same amount whenever it holds less than one; 15 beginner casts at about 4.5 million gas each, 30 casts at about 8.5 million gas each, and the other moves come to about 0.35 ETH at a gas price of 1 gwei. Keep about 0.5 ETH per gwei of gas price on the wallet. What is left stays on the session key, which is derived from the wallet key, so the next run uses it again.

## 1. Deploy a short smoke season

Write a parameters file outside the repository, for example `$env:TEMP\smoke-season.json`. The season starts now and lasts three hours; the values are Unix seconds with a trailing `n`, which Hardhat Ignition reads as integers:

```powershell
$start = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$end = $start + 3 * 60 * 60
[IO.File]::WriteAllText("$env:TEMP\smoke-season.json", "{ `"DeepPullGame`": { `"seasonStart`": `"${start}n`", `"seasonEnd`": `"${end}n`", `"playerCap`": 32 } }")
```

Deploy it under its own deployment id, so Ignition never mixes it with a season deployment:

```powershell
$id = "smoke-$(Get-Date -Format yyyyMMdd-HHmm)"
pnpm --filter @deeppull/contracts exec hardhat ignition deploy ignition/modules/DeepPullGame.ts --network sepolia --parameters "$env:TEMP\smoke-season.json" --deployment-id $id
```

The game address is printed as `DeepPullGame#DeepPullGame` and kept in `packages/contracts/ignition/deployments/<id>/deployed_addresses.json`, which git ignores. The smoke season is not recorded in `deployments/sepolia/`, so the client never lists it.

## 2. Run the smoke test

```powershell
pnpm --filter @deeppull/contracts test:sepolia --game <address of the smoke season>
```

| Option            | Effect                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------- |
| `--casts <n>`     | Cast budget, 1 to 80. Default 45. Casting stops earlier once all seven results appeared. |
| `--until <stage>` | Stops after `register`, `cast`, `sell`, or `buy` (the default, the whole flow).          |

The wrapper asks for the keystore password. The test prints the wallet and session key addresses, the HCU limits, and one line per move with its hash and gas, and per cast its result and the three phases of the cycle. It waits for the travel time and the minimum cast interval like a player, and casts the Shore cells in turn (a cell has no cooldown, ADR 0015). A result that met a drifter is marked "(drifter)". The first 15 casts of the wallet are beginner luck (ADR 0017): they are marked "(beginner luck)", are never Empty, stuck, or a hazard, and their gas is reported in a row of their own.

A run that fails prints what it measured so far and writes no file. Run the same command again: it finds the registration and the session key of the earlier run and finishes a purchase left pending, then plays the stages again from the start with a fresh cast budget and tally, so a rerun can spend up to the whole cast budget again.

## 3. Record the results

1. Commit `packages/contracts/SEPOLIA.md` (generated; do not edit it by hand).
2. Copy the measured values into `docs/PRD.md`: section 12.7 (the per block limit), section 12.8 (gas per function on Sepolia, the margin of `cast` below the cap, the ETH a full progression needs at the measured cast gas), and section 21, items 1, 2, and 5.
3. If `cast` or `scan` leave too little room below the cap on Sepolia, follow PRD 12.7 and 12.8: split the transaction, never remove the feature.

## 4. Reveal the smoke season

After the three hours, reveal it with the season reveal, which also exercises `revealScores`, `publishScores`, and `revealRecords` on Sepolia (PRD 12.9):

```powershell
pnpm --filter @deeppull/contracts reveal:sepolia --game <address of the smoke season>
```

## Rehearsal on the local node

```powershell
$env:LOCAL_RPC_URL = 'http://127.0.0.1:8551'   # optional: keep port 8545 free
pnpm dev:local --controls                         # terminal 1
pnpm --filter @deeppull/contracts smoke:local --season dev --casts 45 --fast-clock   # terminal 2
```

`--fast-clock` moves the clock of the local node instead of waiting for travel and intervals; the scripts refuse it on Sepolia. `--local-account <n>` picks the Hardhat test account (default 2). The local node encrypts nothing, so its cycle times say nothing about Sepolia; its gas is close to the mock numbers of `GAS.md`.

## Where the HCU limits come from

FHEVM v0.12 added per block HCU metering: the `HCULimit` contract enforces per block, per transaction, and per transaction depth limits, and a whitelist lets privileged callers bypass the block limit ([changelog](https://docs.zama.org/protocol/changelog)). The documentation publishes the two per transaction limits ([HCU](https://docs.zama.org/protocol/solidity-guides/development-guide/hcu)) but no value for the block limit, so the test reads all three on chain. It starts at the ACL address of the Sepolia preset of `@zama-fhe/sdk`, follows `ACL.getFHEVMExecutorAddress()` and `FHEVMExecutor.getHCULimitAddress()`, and calls `getGlobalHCUCapPerBlock()`, `getMaxHCUPerTx()`, `getMaxHCUDepthPerTx()`, `isBlockHCUWhitelisted(game)`, and `getVersion()` of `HCULimit`, as `src/contracts/HCULimit.sol` of `@fhevm/host-contracts-cleartext` 0.13.1 declares them.
