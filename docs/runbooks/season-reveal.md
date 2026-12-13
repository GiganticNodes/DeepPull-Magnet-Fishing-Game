# Runbook: reveal a season after it ends

After a season ends, its secrets come out in three steps (PRD 8.14, CLAUDE.md section 16): `revealScores`, the public decryption of the lifetime earnings with one KMS proof and `publishScores`, then `revealRecords` for every player in batches of at most 40 records. Anyone may run them; this runbook exists so they are not forgotten. The scripts call the same public functions as anybody and have no power over outcomes.

One command runs all of it. It reads the chain first and sends only what is missing, so it can be run again after any failure or interruption, and a step somebody else finished (for example a player on the Season screen of the client) counts as done.

Every command runs from the repository root in PowerShell. The `pnpm` commands work the same in a POSIX shell; the rehearsal steps that set variables with `$env:` or call `Invoke-RestMethod` need their POSIX form there (`NAME=value pnpm ...`, `curl`).

## Once per machine

1. The Sepolia RPC endpoint is a Hardhat configuration variable. If the deployment runbook already stored it, skip this:

   ```powershell
   pnpm --filter @deeppull/contracts exec hardhat keystore set SEPOLIA_RPC_URL
   ```

2. Store the key of the **season operations wallet**. It is a separate wallet funded with Sepolia ETH, never the deployer key: the deployer key is used for deployment and pause only (CLAUDE.md section 14).

   ```powershell
   pnpm --filter @deeppull/contracts exec hardhat keystore set SEASON_OPS_PRIVATE_KEY
   ```

   The keystore is encrypted and lives outside the repository. The wrapper asks for its password when it runs and hands the two values to the script through its environment only; they never appear in arguments, files, or output. An environment variable of the same name takes precedence over the keystore, as everywhere in Hardhat.

3. Fund the operations wallet. The gas of each step, measured on the mock (`packages/contracts/GAS.md`; Sepolia numbers are in `packages/contracts/SEPOLIA.md` once the smoke test has run): `revealScores` about 0.15 million, `publishScores` about 0.32 million, and a full `revealRecords` batch of 40 records about 4.2 million. A season with `R` cast records in total needs about `R / 40` batches, so 1,000 records are about 25 batches and 105 million gas: 0.1 ETH at a gas price of 1 gwei.

## Reveal

1. Make sure the bindings know the season: `pnpm install`, then `pnpm build`. The script refuses a season that `@deeppull/fhe-client` does not record, and bindings whose season end differs from the chain.

2. Run the reveal of the season:

   ```powershell
   pnpm --filter @deeppull/contracts reveal:showcase   # the 12 hour showcase season
   pnpm --filter @deeppull/contracts reveal:live       # the 30 day live season
   ```

   Before the season end it prints when the reveal opens and sends nothing. Afterwards it prints the plan (players, cast records, records revealed so far, the state of the scores), then one line per transaction with its hash, block, and gas. It prints addresses, hashes, and counts only.

3. Read the last line:
   - `The reveal is complete.` Done.
   - `Stopped after N transactions as asked.` Run the same command again (see `--max-steps` below).
   - `Steps left: N. Somebody else is revealing at the same time.` Run the same command again.
   - `Failed: ...` Nothing is lost. Fix the cause (funds, RPC, relayer) and run the same command again; it resumes where the chain is.

4. Check the result in the client: the Season screen shows the scores as published, the Tycoon board, and every angler with all casts revealed. Open the Verification page and check one cast on chain.

### Options

Arguments after the script name go to the reveal:

| Option            | Effect                                                                                                   |
| ----------------- | -------------------------------------------------------------------------------------------------------- |
| `--max-steps <n>` | Sends at most `n` transactions, then stops. Run again to go on. Spreads a long reveal over several runs. |

For a season that is not recorded in the bindings, such as a short smoke season, name its address:

```powershell
pnpm --filter @deeppull/contracts reveal:sepolia --game <address>
```

## What the script does

1. Reads `revealState()`, `playerCount()` and `playerAt(i)`, then `recordCount(player)` and `recordsRevealedOf(player)` for every player.
2. Plans the missing steps with the planner of `@deeppull/fhe-client` (`planReveal`), the same steps the Season screen runs.
3. Before each step it reads the one fact the step depends on again:
   - `revealScores()` unless the scores are revealed.
   - `publishScores(cleartexts, proof)` unless they are published. It reads `lifetimeEarningsOf` of every player in registration order, leaves out the players who never sold (no handle, final earnings 0), and decrypts the rest with one KMS proof through the Node relayer of the Zama SDK. When nobody sold, it publishes with an empty proof, which the contract accepts.
   - `revealRecords(player, fromRecord, count)` in order, `count` at most `RECORD_REVEAL_BATCH_MAX` (40). A batch somebody else revealed in part starts after their part; a batch they revealed in full is skipped.
4. A refusal that means somebody else was first (`ScoresAlreadyRevealed`, `ScoresAlreadyPublished`, `NothingToReveal`) counts as done; `RevealOutOfOrder` makes it read the progress again and resend, up to three times.

## Rehearsal on the local node

```powershell
$env:LOCAL_RPC_URL = 'http://127.0.0.1:8551'   # optional: keep port 8545 free
pnpm dev:local --controls                         # terminal 1: node and season "dev"

# terminal 2, same LOCAL_RPC_URL: play a few casts with three test accounts
pnpm --filter @deeppull/contracts smoke:local --season dev --casts 45 --fast-clock
pnpm --filter @deeppull/contracts smoke:local --season dev --casts 3 --until cast --fast-clock --local-account 3
pnpm --filter @deeppull/contracts smoke:local --season dev --until register --local-account 4
```

Move the clock of the local node past the season end (31 days), which only a local node allows:

```powershell
$rpc = 'http://127.0.0.1:8551'
Invoke-RestMethod $rpc -Method Post -ContentType 'application/json' -Body '{"jsonrpc":"2.0","id":1,"method":"evm_increaseTime","params":[2678400]}'
Invoke-RestMethod $rpc -Method Post -ContentType 'application/json' -Body '{"jsonrpc":"2.0","id":2,"method":"evm_mine","params":[]}'
```

Then reveal, interrupted after the first record batch, and resume:

```powershell
pnpm --filter @deeppull/contracts reveal:local --season dev --max-steps 3
pnpm --filter @deeppull/contracts reveal:local --season dev
pnpm --filter @deeppull/contracts reveal:local --season dev   # prints: Nothing is left to reveal.
```

On the local node the scripts sign with Hardhat test accounts (`--local-account <n>`; the reveal uses account 9) and decrypt with the cleartext relayer. Stop the node with Ctrl+C when done.
