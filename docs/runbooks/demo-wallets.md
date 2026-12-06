# Demo and judge wallets

Judges get three pre-progressed wallets on the live season (PRD section 18.3): one at the rope stage, one with the heavy truck, and one with the crane truck and a level 3 detector. This runbook creates them, plays them to their stage with `tools/demo-bot`, and turns them into judge links.

## What the bot does and does not do

`@deeppull/demo-bot` plays each wallet through the same contract functions as any player. The wallet sends its own transactions (the contract accepts the wallet as the sender of every gameplay function), so no session key is involved.

- It follows the main progression of PRD section 9.2 and stops at the target stage:

  | Stage            | Purchases                                                                | Coins  |
  | ---------------- | ------------------------------------------------------------------------ | ------ |
  | `rope`           | Rope magnet levels 2 and 3, cable level 2                                | 480    |
  | `heavyTruck`     | The main progression up to the heavy truck (10 purchases)                | 6,480  |
  | `craneDetector3` | The main progression up to the crane truck, then detector levels 1, 2, 3 | 26,780 |

- It fishes the lake with the best estimated income with the strongest tool allowed there, casts the best cell its cable reaches, returns to stuck objects once its tool lifts them, opens caught containers at once, uses a treasure map in a private lake, sells when the hold reports Cargo Full or the next purchase is affordable, fills the tank before a trip the fuel does not cover, and buys with the two step purchase and its KMS proof.
- It obeys every on chain limit like a player: it waits for the arrival and the minimum interval between casts instead of sending a transaction that would revert. A cell has no cooldown (ADR 0015): the bot may cast the same cell again at once, and it learns from a cast's result only when the magnet met the cell's own object, not a drifter.
- It never calls an owner function and never uses the test harness of the local node. Its fast forward mode (`--fast-forward`) advances the clock of a local Hardhat node and refuses to start on any other network: the configured network, the chain id, the RPC host, and the node's own client version must all say "local Hardhat".
- Its log holds addresses, transaction hashes, places, cells, record ids, and purchases (whose success flag is public). It never prints a key, an RPC address, or a decrypted value. Decrypted values stay in memory.
- It resumes after a restart from chain state: the profile and the pending purchase are read back, and the records of the current hold are decrypted again to find unopened containers. A purchase stopped between its two steps is finished first.

## Before you start

1. The live season is deployed and `packages/contracts/deployments/sepolia/live.json` exists (`docs/runbooks/season-deploy.md`).
2. Build once so the bot knows the season: `pnpm build`. The bot says so when the season is missing from `@deeppull/fhe-client`.
3. A Sepolia RPC endpoint with a generous rate limit. The public endpoint of the SDK preset works for short runs only.

## 1. Create the wallets

Create one fresh wallet per judge stage. Never reuse a wallet that holds anything of value: the judges receive the key.

```powershell
pnpm --filter @deeppull/demo-bot exec node --input-type=module -e "import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'; const key = generatePrivateKey(); console.log(privateKeyToAccount(key).address); console.log(key)"
```

The command prints the address and the key on your own terminal only. Put the key straight into a password manager. Never commit it, paste it into an issue, a pull request, a chat, or a log.

## 2. Fund the wallets

Send Sepolia ETH to each address from a faucet or another testnet wallet. Every move is a transaction: a median run of the whole main progression makes about 530 transactions (PRD section 9.2), and the bot adds a second transaction to each purchase (the finalization) and one per fuel purchase. The gas of each function on Sepolia is recorded in `packages/contracts/SEPOLIA.md` by `test:sepolia`; multiply by the current gas price for a budget, then keep a margin for the judges, whose judge link funds a session key from the wallet. `pnpm --filter @deeppull/demo-bot status` shows each balance, and the bot stops a wallet with "holds too little ETH for gas: top it up and run again" when it runs dry.

## 3. Configure the bot

The bot reads the single `.env` at the repository root (git ignored, ADR 0012). If it does not exist yet:

```powershell
Copy-Item .env.example .env
```

Fill in the demo bot section of the root `.env` (the bot loads only these names):

```dotenv
BOT_NETWORK=sepolia
SEPOLIA_RPC_URL=<your endpoint>
BOT_SEASON=live
BOT_PRIVATE_KEYS=<rope key>,<heavy truck key>,<crane key>
BOT_TARGETS=rope,heavyTruck,craneDetector3
BOT_FAST_FORWARD=0
```

Check the setup without playing; it prints public state only:

```powershell
pnpm --filter @deeppull/demo-bot status
```

## 4. Rehearse on a local node (recommended)

Use a free port so a node of your own keeps running:

```powershell
# Terminal 1: a local node with a development season
$env:LOCAL_RPC_URL = 'http://127.0.0.1:8552'; pnpm dev:local

# Terminal 2: the bot against it, skipping waits
$env:BOT_NETWORK = 'localhost'; $env:LOCAL_RPC_URL = 'http://127.0.0.1:8552'; $env:BOT_SEASON = 'dev'
$env:BOT_PRIVATE_KEYS = '<local test keys>'; $env:BOT_TARGETS = 'rope,heavyTruck'
pnpm --filter @deeppull/demo-bot start --fast-forward
```

Variables set in the shell win over the root `.env`. Never use a judge key on the local node. Accounts 2 and up of the public Hardhat test mnemonic hold test ETH on every local node and are not used by `dev:local` (account 0 deploys, account 1 is the client's test wallet); this prints their keys:

```powershell
pnpm --filter @deeppull/demo-bot exec node --input-type=module -e "import { toHex } from 'viem'; import { mnemonicToAccount } from 'viem/accounts'; for (const index of [2, 3]) { const account = mnemonicToAccount('test test test test test test test test test test test junk', { addressIndex: index }); console.log(toHex(account.getHdKey().privateKey)); }"
```

The local node encrypts nothing, so the rehearsal checks the play, not the cost. Stop the bot and then the node with Ctrl+C when you are done.

## 5. Play the wallets on Sepolia

```powershell
pnpm --filter @deeppull/demo-bot start
```

One loop per wallet runs in parallel. A wallet stops with `target <stage> reached at Town with the ...` once its plan is bought and its holds are sold; the run ends when every wallet stopped. Expect hours, not minutes: the simulated median reaches the heavy truck after about 2 hours and the crane after about 3.5 hours of play (PRD section 9.2), and on Sepolia every move also waits for a block and every cast for its decryption.

- Ctrl+C stops after the move in progress; a second Ctrl+C stops at once. Starting again resumes where the chain says the wallet is.
- `failed (n)` lines are retried with a growing pause; six failures in a row stop that wallet. RPC rate limits are the usual cause: use a better endpoint and start again.
- When the season is paused, the bot waits and looks again every minute.

## 6. Check the result

```powershell
pnpm --filter @deeppull/demo-bot status
```

Each line shows the address, the ETH balance, the stage progress (`rope 3/3`, `heavyTruck 10/10`, `craneDetector3 17/17`), the place, and the kit. Then open each judge link once yourself in a private browser window (step 7) and check that the banner, the vehicle, and the tools match.

## 7. Form the judge links

A judge link carries the wallet key in the URL fragment, which the browser never sends to a server:

```
https://<client host>/play?season=live#judge=<key>
```

The `season` parameter keeps the link on the live season whatever `VITE_DEFAULT_SEASON` says (it is `showcase` while the showcase season runs).

The client reads the key once, removes it from the address bar, keeps the account in memory, and shows the "Judge wallet" banner (ruling 4 of `docs/superpowers/plans/2026-11-11-season-operations.md`). Put the three links into the submission form and nowhere else: not in the repository, the README, the pitch video, the X post, or a message. After the competition, treat the three wallets as public and never use them again.
