# Runbook: deploy a season to Sepolia

This runbook deploys one season instance of `DeepPullGame` to Sepolia, verifies it on Etherscan, and records it so that the client finds it. Follow it in Windows PowerShell from the repository root. The `pnpm` commands also work in a POSIX shell; set an environment variable with `NAME=value pnpm ...` there instead of `$env:`.

The submission has two season instances (PRD sections 8.14, 17, and 18.3):

| Season     | Deploy on         | Length                               | Ends                                                                      | Command                                             |
| ---------- | ----------------- | ------------------------------------ | ------------------------------------------------------------------------- | --------------------------------------------------- |
| `showcase` | December 13, 2026 | 12 hours (`SHOWCASE_SEASON_SECONDS`) | 12 hours after its deployment, fully revealed the same day or December 14 | `pnpm --filter @deeppull/contracts deploy:showcase` |
| `live`     | December 13, 2026 | 30 days (`LIVE_SEASON_SECONDS`)      | 30 days after its deployment (January 12, 2027)                           | `pnpm --filter @deeppull/contracts deploy:live`     |

Both take `PLAYER_CAP` (32) players. The lengths and the cap come from `packages/game-data/src/rules.ts`; nobody types them by hand. The showcase season lasts 12 hours and both seasons are deployed on December 13 (ADR 0023), so the showcase season is played, ends, and is fully revealed before the submission deadline (December 14, 2026, 23:59 AOE).

Three rules hold throughout:

- **A season is deployed once.** Its window and player cap are constructor arguments and never change. The script refuses to run when `packages/contracts/deployments/sepolia/<season>.json` exists. A rule change is a new season with an ADR, never a second deployment over a recorded one (`CLAUDE.md` sections 7 and 16).
- **Secrets live in the Hardhat keystore only.** Never put the RPC address, the deployer key, or the Etherscan key in a file, an environment variable, the shell history, an issue, or a chat. The scripts print addresses, transaction hashes, and public parameters, nothing else.
- **The deployer has no power over outcomes.** It becomes the owner of the season, and the owner can only pause and unpause new gameplay actions (`CLAUDE.md` section 7, rule 15).

## What the deploy script does

`packages/contracts/tasks/deploy-season.ts`, run by `deploy:showcase` and `deploy:live`:

1. Refuses when the season's record exists. Nothing is sent.
2. Works out the window: the season starts at the latest block, or at `SEASON_START` when it is set, and lasts the length of the season. A `SEASON_START` in the past is refused.
3. Prints the plan (season, network, deployer and balance, start, end, player cap) and asks for a confirmation.
4. Keeps the window in `packages/contracts/ignition/deployments/sepolia-<season>/season-window.json`, then deploys the Ignition module `ignition/modules/DeepPullGame.ts`: nine libraries, the game, and the 12 `initLakeZone` calls that store the lake zone tables. Nothing else initializes a season.
5. Reads the window and `tablesReady()` back from the game, then writes `packages/contracts/deployments/sepolia/<season>.json`.
6. Lists every transaction of the deployment with its hash, prints the addresses, and verifies the game and its libraries on Etherscan.

The script builds the contracts with the production profile of Hardhat first, like `hardhat ignition deploy` does.

## The order on Sepolia

The lake tables are part of the deployment: there is no separate initialization command, and the script writes no record unless `tablesReady()` is true.

1. Store the four keystore variables (section 1).
2. Rehearse on a local node, including a local smoke test and reveal (section 2).
3. Fund the deployer and the season operations wallet (section 3).
4. Measure on Sepolia first: deploy a short smoke season and run `test:sepolia` on it (`docs/runbooks/sepolia-smoke.md`, steps 1 to 3). It shows the gas of `cast` against the cap on Sepolia before a season instance is spent. If `cast` leaves too little room below the cap, stop here: a season is deployed once.
5. Deploy the showcase season (section 4), verify it (section 5), commit the record (section 7), and run `pnpm build` (section 8).
6. Play the showcase season during its 12 hours, with the client and with `tools/demo-bot` (`BOT_SEASON=showcase`, wallets of their own, never the judge wallets). A season nobody played has nothing to reveal or verify.
7. After its end, reveal it (`docs/runbooks/season-reveal.md`). Reveal the smoke season too (`docs/runbooks/sepolia-smoke.md`, step 4).
8. Deploy the live season with steps 5 and 6 of this list, on December 13 as well (it does not wait for step 7), then progress the judge wallets (`docs/runbooks/demo-wallets.md`).

## 1. One time setup

### Tools

```powershell
pnpm install
pnpm build
```

### The deployer wallet

Create a new wallet for deployments only. It is not a demo, judge, or personal wallet (`CLAUDE.md` section 14). It deploys both seasons and keeps the right to pause them, so keep it after the deployment.

### The keystore

The deploy script reads three Hardhat configuration variables from the encrypted keystore, which lives outside the repository:

```powershell
pnpm --filter @deeppull/contracts exec hardhat keystore set SEPOLIA_RPC_URL
pnpm --filter @deeppull/contracts exec hardhat keystore set SEPOLIA_PRIVATE_KEY
pnpm --filter @deeppull/contracts exec hardhat keystore set ETHERSCAN_API_KEY
pnpm --filter @deeppull/contracts exec hardhat keystore list
```

- The first `set` creates the keystore and asks you to choose its password. Every later command that needs a value asks for that password.
- Hardhat asks for each value at a masked prompt. Never pass a value on the command line.
- `SEPOLIA_RPC_URL`: the HTTPS endpoint of a Sepolia RPC provider. It usually contains the provider's API key, so treat it as a secret.
- `SEPOLIA_PRIVATE_KEY`: the private key of the deployer wallet, as `0x` followed by 64 hexadecimal characters.
- `ETHERSCAN_API_KEY`: an API key of an etherscan.io account. Hardhat uses the Etherscan API v2, where one key serves every chain, Sepolia included.
- `keystore list` shows the names, never the values. `keystore path` shows where the file lives. To replace a value, add `--force` to `keystore set`.

The smoke test and the reveal sign with a fourth variable, the key of the season operations wallet. It is a separate wallet, never the deployer (`docs/adr/0005-season-ops-workspace.md`):

```powershell
pnpm --filter @deeppull/contracts exec hardhat keystore set SEASON_OPS_PRIVATE_KEY
```

## 2. Rehearse on a local node

Rehearse the same script on a local Hardhat node before every Sepolia deployment. Pick a free port, for example 8546.

Terminal 1, the node:

```powershell
$env:LOCAL_RPC_URL = 'http://127.0.0.1:8546'
pnpm --filter @deeppull/contracts exec hardhat node --port 8546
```

Terminal 2, the rehearsal:

```powershell
$env:LOCAL_RPC_URL = 'http://127.0.0.1:8546'
pnpm --filter @deeppull/contracts rehearse:showcase   # deploys and records the season on the node
pnpm --filter @deeppull/contracts rehearse:showcase   # must refuse: the season is recorded
pnpm --filter @deeppull/fhe-client run codegen        # must report the rehearsed season
```

The rehearsal asks for no confirmation and skips Etherscan. To rehearse a later start, set `SEASON_START` first (section 4).

Then play and reveal the rehearsed season on the same node. The season scripts read the built bindings, so build the client package first. On a local node the smoke test may play the showcase season; on Sepolia it refuses it.

```powershell
pnpm --filter @deeppull/fhe-client build
pnpm --filter @deeppull/contracts smoke:local --season showcase --casts 45 --fast-clock
pnpm --filter @deeppull/contracts reveal:local --season showcase   # refuses: the season has not ended
Invoke-RestMethod $env:LOCAL_RPC_URL -Method Post -ContentType 'application/json' -Body '{"jsonrpc":"2.0","id":1,"method":"evm_increaseTime","params":[180000]}'
Invoke-RestMethod $env:LOCAL_RPC_URL -Method Post -ContentType 'application/json' -Body '{"jsonrpc":"2.0","id":2,"method":"evm_mine","params":[]}'
pnpm --filter @deeppull/contracts reveal:local --season showcase   # ends with: The reveal is complete.
```

When you are done, stop the node with Ctrl+C and remove the rehearsal records, then run the codegen and the build again so the client forgets them:

```powershell
Remove-Item packages/contracts/deployments/localhost/showcase.json, packages/contracts/deployments/localhost/live.json -ErrorAction SilentlyContinue
pnpm --filter @deeppull/fhe-client run codegen
pnpm --filter @deeppull/fhe-client build
```

Rehearsal files are ignored by git: `packages/contracts/deployments/localhost/` and `packages/contracts/ignition/deployments/local-*/`. Leave `deployments/localhost/dev.json` alone; it belongs to `pnpm dev:local`.

## 3. Fund the deployer and the operations wallet

`packages/contracts/GAS.md` gives the gas of one season deployment, measured on the FHEVM mock: 72,596,947 gas (19,095,196 for the contracts and 53,501,751 for the 12 `initLakeZone` calls). Sepolia numbers replace it once a season is deployed (PRD section 21, item 2).

The cost is that gas times the gas price: about 0.073 ETH per gwei of gas price, or 0.11 ETH per gwei with half again as a margin. Read the current Sepolia gas price on Etherscan. At 2 gwei a season costs about 0.15 ETH, 0.22 ETH with the margin; at 10 gwei about 0.73 ETH, 1.1 ETH with the margin. The script prints the balance before it asks for the confirmation.

The deployer pays for every deployment: the smoke season is a full season deployment as well. With the margin:

| Wallet                                | Pays for                                          | ETH per gwei of gas price  |
| ------------------------------------- | ------------------------------------------------- | -------------------------- |
| Deployer (`SEPOLIA_PRIVATE_KEY`)      | The smoke season and the showcase season          | 0.22                       |
| Deployer (`SEPOLIA_PRIVATE_KEY`)      | The live season, later                            | 0.11                       |
| Operations (`SEASON_OPS_PRIVATE_KEY`) | The smoke test (`docs/runbooks/sepolia-smoke.md`) | 0.5                        |
| Operations (`SEASON_OPS_PRIVATE_KEY`) | Each reveal (`docs/runbooks/season-reveal.md`)    | 0.1 per 1,000 cast records |

Running out of ETH halfway is not fatal: fund the deployer and run the same command again (section 6).

## 4. Deploy

```powershell
pnpm --filter @deeppull/contracts deploy:showcase
```

1. Hardhat asks for the keystore password.
2. The script prints the plan. Check every line:
   - `Network` is `sepolia (chain 11155111)`.
   - `Deployer` is the deployment wallet, and its balance covers the cost of section 3.
   - `Season start` is now (or your `SEASON_START`), and `Season end` is 12 hours (showcase) or 30 days (live) later.
   - `Player cap` is 32.
3. Type `y` and press Enter. Any other answer cancels, and nothing is sent.
4. Ignition deploys in four batches and waits for 5 confirmations of each transaction, so the deployment takes several minutes. Keep the terminal open.
5. The script lists every transaction with its hash, prints the address of the game and of each library, and names the record it wrote.
6. Etherscan verification follows (section 5).

Keep the output of the run: it is the transaction log of the season.

### Starting later than the deployment

`SEASON_START` moves the start of the season. It takes a date (midnight UTC) or a date and time with a zone; a time without a zone is refused, because it would depend on the clock settings of the computer. A start in the past is refused.

```powershell
$env:SEASON_START = '2026-12-09T12:00:00Z'   # also accepted: '2026-12-09', '2026-12-09T19:00+07:00'
pnpm --filter @deeppull/contracts deploy:live
Remove-Item Env:SEASON_START
```

## 5. Etherscan verification

The script verifies the game and its nine libraries, with their constructor arguments and library links, on Etherscan only (`verify` in `packages/contracts/hardhat.config.ts`). The season is deployed and recorded whatever happens here.

If verification did not finish, for example because Etherscan has not indexed the new contracts yet, wait a few minutes and run:

```powershell
pnpm --filter @deeppull/contracts verify:showcase   # or verify:live
```

Contracts that are already verified are skipped. The command reads `packages/contracts/ignition/deployments/sepolia-<season>/`, so it also works later from another computer once that folder is committed.

## 6. If the deployment stops halfway

The window is stored before the first transaction is sent. Run the same command again: it shows `(resuming the deployment started earlier)`, keeps the stored window, and Ignition sends only what is missing. Leave `SEASON_START` unset, or set it to the stored start; any other value is refused, because the game may already exist with the stored window.

If Ignition stops with an internal error about a future it cannot resume (a run that was killed while Ignition wrote its journal), list the transactions of the deployment:

```powershell
pnpm --filter @deeppull/contracts exec hardhat ignition transactions sepolia-showcase --network sepolia
```

- If the future that Ignition names has no transaction in the list, nothing was sent for it. Clear it and run the deploy command again:

  ```powershell
  pnpm --filter @deeppull/contracts exec hardhat ignition wipe sepolia-showcase "DeepPullGame#initLake2Zone2" --network sepolia
  pnpm --filter @deeppull/contracts deploy:showcase
  ```

- If a transaction was sent for it, do not wipe it. Follow the command in Ignition's error message (`hardhat ignition track-tx <hash> sepolia-showcase`) instead.

A resumed deployment keeps the start of the first attempt, so a long pause shortens the season. Only when `ignition transactions` lists no transaction at all may you delete the folder `packages/contracts/ignition/deployments/sepolia-<season>/` to start over with a new window.

## 7. Commit the deployment

The record is the only place in the repository that holds the address of a season; `@deeppull/fhe-client` reads it. The Ignition folder holds the transaction journal, the build information that Etherscan verification needs, and the window of the season. Commit both on a branch:

```powershell
git switch -c chore/contracts-showcase-season
git add packages/contracts/deployments/sepolia/showcase.json packages/contracts/ignition/deployments/sepolia-showcase
git commit -m "chore(contracts): record the showcase season on Sepolia"
```

Check `git diff --cached` before the commit: it must contain no key and no RPC address. The keystore never writes into the repository, so a secret in the diff means something went wrong; stop and investigate.

## 8. Rebuild the client bindings

```powershell
pnpm build
```

The codegen of `@deeppull/fhe-client` reads `packages/contracts/deployments/`, so the build picks up the new season. Check that `packages/fhe-client/src/generated/deployments.ts` lists it with `"network": "sepolia"`. A record that does not match its folder, file name, or chain fails this step.

## 9. Afterwards

- Add the address of the game to the deployed addresses in `README.md` (PRD section 18.4).
- After the showcase season ends, reveal it: `docs/runbooks/season-reveal.md`.
- Never deploy a recorded season again, and never delete a Sepolia record to make the script run.
