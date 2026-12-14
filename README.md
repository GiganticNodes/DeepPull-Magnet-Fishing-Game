# Deep Pull

Deep Pull (working title) is a confidential 3D magnet fishing game that runs in the browser. Players drive around a small region with four lakes, throw magnets into the water, and pull up whatever iron or steel hides on the lakebed: junk, antiques, sunken vehicles, safes, and treasure chests.

The lakebed is confidential. Every cell, every catch, every container roll, every detector signal, and every coin balance is encrypted with fully homomorphic encryption (FHE) on the Zama Protocol. Players only learn what their own actions earn them, and the game would break if this state were public.

Deep Pull is built for the Zama Developer Program Mainnet Season 5 (Confidential Gaming) and runs on Ethereum Sepolia.

- Product requirements: [docs/PRD.md](docs/PRD.md)
- Engineering rules for contributors and coding agents: [CLAUDE.md](CLAUDE.md)
- Implementation plans: [docs/superpowers/plans](docs/superpowers/plans)
- Third party assets and licenses: [CREDITS.md](CREDITS.md)

## Requirements

- Node.js 24 (see `.nvmrc`). On Windows use `nvm-windows` or `fnm`.
- pnpm 10.19.0, the version pinned in the `packageManager` field of `package.json`.
- Git with long paths enabled on Windows (see Windows notes).

## Setup

Run everything from the repository root. The commands work in PowerShell and in POSIX shells.

```powershell
pnpm install
Copy-Item .env.example .env   # the single settings file of the repository, git ignored
pnpm build
pnpm test
```

All settings live in one git ignored `.env` at the repository root, created from the committed `.env.example`: the web client (`VITE_` variables), the asset pipeline (`FFMPEG_PATH`, `BLENDER_PATH`, `TOKTX_PATH`, `ELEVENLABS_API_KEY`), and the demo bot (`BOT_*`, `SEPOLIA_RPC_URL`, `LOCAL_RPC_URL`). No workspace has its own `.env`. A variable set in the shell wins over the file. Only `VITE_` variables reach the browser, and the build fails if a secret of the file shows up in the bundle (ADR 0012). Contract deployment secrets are not in `.env`: they stay in the encrypted Hardhat keystore (see Contracts).

## Commands

| Command          | What it does                                                |
| ---------------- | ----------------------------------------------------------- |
| `pnpm build`     | Builds every workspace in dependency order (Turborepo)      |
| `pnpm test`      | Runs every workspace test suite                             |
| `pnpm lint`      | ESLint per workspace, Prettier check, repository text check |
| `pnpm typecheck` | TypeScript without emit for every workspace                 |
| `pnpm format`    | Formats the repository with Prettier                        |
| `pnpm dev:local` | Starts a local Hardhat node with a development season       |
| `pnpm dev`       | Starts the game client at `http://localhost:5173`           |

## Run the game locally

The local chain is a Hardhat node with the cleartext FHEVM stack. It encrypts nothing, the client says so in its header, and it is a development and test target only. The local flow needs no variable in `.env` and no wallet extension.

**Once, after cloning** (Node.js 24 and pnpm as in Requirements):

```powershell
pnpm install
Copy-Item .env.example .env   # only if there is no .env yet
pnpm build                    # compiles the contracts and builds every package the client imports
```

`pnpm build` also runs the asset pipeline. It writes KTX2 textures only when it finds KTX-Software's `toktx`: set `TOKTX_PATH` in `.env` (for example `C:/Program Files/KTX-Software/bin/toktx.exe`) or put `toktx` on `PATH`. Without it the models keep PNG textures.

**Terminal 1: the local chain.** Keep it open; Ctrl+C stops the node.

```powershell
pnpm dev:local
```

This one command starts the node on `127.0.0.1:8545`, deploys the `dev` season (30 days, 32 places) with its lake tables, writes `packages/contracts/deployments/localhost/dev.json`, and rebuilds `@deeppull/fhe-client` so the client finds the season. No separate deploy or build step is needed. Add `--verbose` to see every request the node serves. To deploy to a node that already runs, use `pnpm --filter @deeppull/contracts deploy:local`.

Wait until Terminal 1 prints "The local season is ready at http://127.0.0.1:8545" before you open the browser; the page also retries by itself.

**Terminal 2: the client.**

```powershell
pnpm --filter @deeppull/web exec vite --port 5173 --strictPort
```

`pnpm dev` starts the same development server, but moves to another port when 5173 is taken.

**In the browser**, open `http://localhost:5173`:

1. Click "Use the local test wallet" (Hardhat account 1).
2. On a new chain, click "Start fishing" to register; if the angler exists but this browser has no session key, click "Renew the session".
3. Click "Sign the permit" to read your own coins and catches.
4. Play the tutorial, or press "Skip" on its lines.

**Controls** (keyboard and mouse; every key can be changed in the settings):

| Key            | Action                                                         |
| -------------- | -------------------------------------------------------------- |
| WASD or arrows | Walk, or drive                                                 |
| Shift          | Run                                                            |
| Space          | Jump; handbrake while driving; throw while fishing (one press) |
| H              | Horn while driving                                             |
| E              | Interact: people, counters, doors, travel posts                |
| F              | Get in and out of the vehicle                                  |
| T              | Take out the magnet at a lake shore to fish, and put it away   |
| Q              | Change the magnet while fishing                                |
| M              | Map                                                            |
| Tab, J         | Inventory, journal                                             |
| Esc            | Close                                                          |
| F3             | Debug overlay                                                  |

**Notes**

- The development server picks the season from `?season=` in the address, else `VITE_DEFAULT_SEASON`, else the local season. While no Sepolia season is recorded under `packages/contracts/deployments/sepolia/`, it opens the local one; once one is, open `http://localhost:5173/?season=dev` to play locally.
- A restart of `pnpm dev:local` starts a fresh chain that forgets every season: the test wallet registers again. The test wallet keeps its connection in memory, so connect it again after a reload. When `dev:local` rebuilds the client bindings, the development server reloads the page by itself, so it never keeps the address of an earlier season.
- While the local chain is not running, or the season is not deployed yet, the page says so, checks again by itself (every 2 s, then up to 10 s apart), and goes on once the season is ready. "Try again" checks at once.
- If the start hangs, reload with Ctrl+Shift+R. If that does not help, click "Reset local game data" when the loading screen offers it: it forgets the settings of this browser, never the angler, coins, or catches.
- Vite keeps its dependency cache in `apps/web/node_modules/.vite-deeppull`. If it is broken, stop Vite, delete that folder, and start Vite again.

`pnpm dev:local --controls` deploys the season as the test harness instead, whose setters give a registered test wallet coins or treasure maps, so every screen can be reached without playing up to it:

```powershell
$env:GRANT_COINS = '20000'; $env:GRANT_MAPS = '2'
pnpm --filter @deeppull/contracts local:grant   # GRANT_WALLET defaults to the local test wallet
```

The setters have no access control: the harness is for the local node only. Granted maps have no `ContainerOpened` event behind them, so the client cannot place the treasure cells they lead to and hides those marks. A production build of the client never opens the local node: it lists the seasons on Sepolia and nothing else.

## Repository layout

This is a pnpm workspace monorepo orchestrated by Turborepo. The full target layout is described in `CLAUDE.md` section 2; workspaces are added as the plans in `docs/superpowers/plans` are carried out.

| Workspace             | Package                 | Purpose                                                                         |
| --------------------- | ----------------------- | ------------------------------------------------------------------------------- |
| `packages/config`     | `@deeppull/config`      | Shared presets, the repository text check, and the root `.env` loader           |
| `packages/game-data`  | `@deeppull/game-data`   | Single source of truth for items, lakes, odds, prices, and the generated tables |
| `tools/economy-sim`   | `@deeppull/economy-sim` | Economy simulator: per cast analytics and the progression of PRD section 9      |
| `tools/season-ops`    | `@deeppull/season-ops`  | Season reveal and Sepolia smoke test, run through the contracts wrappers        |
| `packages/contracts`  | `@deeppull/contracts`   | Season contracts on the Zama Protocol (FHEVM), built and tested with Hardhat 3  |
| `packages/fhe-client` | `@deeppull/fhe-client`  | Zama SDK configuration, networks, contract bindings, and season instances       |
| `packages/ui`         | `@deeppull/ui`          | Shared React interface primitives and the design tokens                         |
| `apps/web`            | `@deeppull/web`         | The game client: Vite, React, and PlayCanvas                                    |
| `tools/demo-bot`      | `@deeppull/demo-bot`    | Scripted player that plays the demo and judge wallets to their stage            |

## Game data

`@deeppull/game-data` holds every number of the game: the item catalog, lakes and zones, odds, prices, fuel, missions, museum points, and cosmetics. Nothing else in the repository may hard code these values.

From the authored data it derives the tables the contract and the client share:

- **Lake zone tables**: for each of the 4 lakes and 3 zones, a cumulative table over the 65,536 values of an encrypted cell roll. Each entry carries a lower bound and one packed outcome word (item code, weight in grams, value).
- **Container tables**: the cumulative tier thresholds of each container, packed into one constant.

```powershell
pnpm --filter @deeppull/game-data codegen   # validate the data, then write the JSON tables
pnpm --filter @deeppull/game-data test      # checks the data against the numbers in docs/PRD.md
```

Codegen writes `lake-tables.json`, `container-tables.json`, and `catalog.json` into `packages/game-data/dist/generated/`. It refuses to write anything, and so fails the build, when a weight row does not sum to 256, when a lake could spawn something its allowed tools cannot lift at magnet level 3, or when an outcome word field overflows its bits. `pnpm build` runs codegen first.

## Economy simulator

`@deeppull/economy-sim` plays the game with simulated players to check that the progression of PRD section 9 holds. It reads `@deeppull/game-data`, draws cell contents from the same 65,536 slot tables the contract uses, and follows the baseline policy of the Python reference in `tools/economy-sim/reference/`.

```powershell
pnpm --filter @deeppull/economy-sim start                     # 500 players: progression percentiles
pnpm --filter @deeppull/economy-sim start 2000 --detector 2   # more players, with a coil detector
pnpm --filter @deeppull/economy-sim start --stages            # per cast outcome table of PRD 9.3
python tools/economy-sim/reference/economy_sim_reference.py   # the Python reference
```

Results are deterministic for a seed (`--seed <number>`). The simulator must stay within 5 percent of the reference medians; its tests check that. Any change to an economy number needs a new run, and the new percentiles go into the pull request description.

## Contracts

`@deeppull/contracts` holds one season of the game: `DeepPullGame` with the storage and the external API, and the logic libraries it runs through delegatecall. Every external function of PRD section 12.5 is implemented: registration and session keys, travel, casting, containers, selling, purchases, the metal detector, treasure maps, daily missions, cosmetics, the museum, and the season reveal with on chain verification. The tests run on the FHEVM mock of the Hardhat 3 plugin, so they need no network and no key.

```powershell
pnpm --filter @deeppull/contracts test          # every contract test on the FHEVM mock
pnpm --filter @deeppull/contracts test:budget   # measure HCU and gas, rewrite HCU.md and GAS.md
```

`packages/contracts/HCU.md` and `packages/contracts/GAS.md` are written by `test:budget`. The normal test run measures the same functions without writing a file: it fails when a function leaves its budget, when a contract outgrows the code size limit, or when `HCU.md` no longer matches the contracts. After a contract change, run `test:budget` and commit both files.

`packages/contracts/ignition/modules/DeepPullGame.ts` deploys a season: the nine libraries, the game, and the 12 lake zone tables. The season scripts wrap it: they work out the window from `@deeppull/game-data`, refuse a season that is already recorded, write `packages/contracts/deployments/sepolia/<season>.json`, and verify every contract on Etherscan. The procedure, from the keystore setup to the commit of the record, is [docs/runbooks/season-deploy.md](docs/runbooks/season-deploy.md).

```powershell
pnpm --filter @deeppull/contracts deploy:showcase     # the 12 hour showcase season on Sepolia
pnpm --filter @deeppull/contracts deploy:live         # the 30 day live season on Sepolia
pnpm --filter @deeppull/contracts rehearse:showcase   # the same script on a local node (LOCAL_RPC_URL)
```

Sepolia needs `SEPOLIA_RPC_URL`, `SEPOLIA_PRIVATE_KEY`, and `ETHERSCAN_API_KEY` in the Hardhat keystore: `pnpm --filter @deeppull/contracts exec hardhat keystore set <NAME>`.

## Client

`@deeppull/web` is the game client: Vite, React, PlayCanvas, and Rapier (ADR 0010). `@deeppull/fhe-client` gives it the contract ABI, the season instances recorded in `packages/contracts/deployments`, the network presets of the Zama SDK, and the decryption hooks. `@deeppull/ui` holds its interface primitives.

Every system of the contracts has its screen: connect a wallet, register with a session key, sign the decryption permit, travel, cast, sell, and buy; open containers, scan with the detector, and use treasure maps; claim daily missions on the notice board and follow the public feed; buy and wear cosmetics; register finds at the museum and climb the Curator and Progress boards; read the journal and earn badges; manage the session key in the settings; and, after the season, reveal the scores and every cast, read the Tycoon board, and verify any cast in the browser and on chain. The fishing grid shows what the player privately learned: stuck objects with their weight range, detector signals with their age, and treasure cells. Driving, the town on foot, fishing on the water, animals, weather, the 3D assets, and audio come with the open world plan (`docs/superpowers/plans/2026-11-11-open-world.md`).

### The 3D world

One PlayCanvas canvas sits behind the screens (`apps/web/src/scenes/WorldCanvas.tsx`). It loads in its own chunk once the game board opens, so the landing page carries no 3D code, and every action stays reachable from the panels without it. `src/systems/world-layout.ts` places Town, the four lakes, and their roads in meters; each road is exactly as long as the lake's distance in `@deeppull/game-data`. `src/state/world-store.ts` follows the public profile and the chain clock (on foot or driving, the area, the trip under way) and holds nothing confidential. `src/state/settings-store.ts` keeps volume, graphics quality, and key bindings in `localStorage`. Each area renders from its own slot folder (`scenes/world`, `scenes/town`, `scenes/lake`, `scenes/sky`, `entities/*`, `systems/audio`) as primitive placeholders until the models and sounds listed in `src/assets/manifest.ts` exist. Rendering follows `docs/adr/0003-lightweight-rendering.md`.

### Interface

The interface follows `docs/adr/0004-ui-direction.md`, its Quarry Stone look `docs/adr/0021-quarry-stone-interface.md`, and `docs/style-guide-ui.md`. `@deeppull/ui` holds the tokens (`src/styles.css`), the self hosted typefaces (Lilita One for display, Fredoka 500 and 600 for text), the stone ornaments (`src/ornaments.tsx`), the icon set (`src/icons/`, decorative unless given a `title`), and the primitives:

| Primitive                | Use it for                                                                                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Sheet`                  | Every counter, the inventory, the journal, the map, and the settings: a side sheet on wide screens, a bottom sheet on phones, one footer action, Escape closes |
| `Row`, `RowList`         | The content of a sheet: label left, value right; `details` for what only some players want, `action` for one quiet button                                      |
| `Stat`                   | A value of the HUD with its icon: coins (`size="xl"`, `tone="brass"`), detector charges, maps                                                                  |
| `Gauge`                  | A quantity with a range in the HUD: cargo and fuel, the exact value in its name and tooltip                                                                    |
| `IconButton`             | The dock and every icon only control; the label is required and shows with its key in a tooltip                                                                |
| `Tag`                    | A catch, a container's content, a sale total, or a museum find; nothing else gets this treatment                                                               |
| `Chip`                   | The transaction chip, inside the live region of the HUD                                                                                                        |
| `Button`                 | `primary` (brass) for the one main action of a view, `quiet` for the others, `danger` to destroy                                                               |
| `Notice`                 | Only an error or an action the player must take, in one sentence                                                                                               |
| `Badge`                  | A state or a tier name next to a value                                                                                                                         |
| `Spinner`                | A wait that has no chip                                                                                                                                        |
| `Panel`, `Card`, `Meter` | The screens of the first plan, until they move to `Sheet`, `Row`, and `Gauge`                                                                                  |

### What the client keeps to

- The wallet signs `register`, `setSession`, the decryption permit, and gas top ups. A session key in the browser (IndexedDB) sends every other move, holds gas money only, and never receives a decryption right.
- Decrypted values stay in memory. The Zama SDK keeps its permit and its decrypt cache in memory too, so every visit asks for one permit signature, and only when the player presses the button for it.
- A purchase is one action with one progress indicator. A purchase that was left between its two steps is found on chain and finished at the next load.
- A judge link (`?season=live#judge=<key>`) plays a judge wallet whose key stays in the tab's memory: it leaves the address bar at once and is never stored, logged, or sent. See `docs/runbooks/judge-links.md`.

### Sepolia

In the root `.env`, set `VITE_SEPOLIA_RPC_URL` (empty: the public endpoint of the SDK preset) and `VITE_DEFAULT_SEASON` (`live` or `showcase`). The client opens a Sepolia season once its deployment file exists under `packages/contracts/deployments/sepolia/`.

## Decryption in Node scripts

Season scripts, the Sepolia smoke test, and the demo bot decrypt through `@deeppull/fhe-client/node`. The entry loads neither React nor wagmi. It carries the networks, the season instances, the contract ABI, the handle helpers, and `createNodeDecryption`, which behaves like the `useGameDecryption` hook of the client:

```ts
import { createNodeDecryption, gameNetwork, getSeasonInstance } from '@deeppull/fhe-client/node';

const season = getSeasonInstance('showcase', 'sepolia'); // undefined until it is deployed
const network = gameNetwork('sepolia', rpcUrl);
const decryption = createNodeDecryption({ network, account, contract: season.game });
const [coins] = await decryption.decryptOwn([coinsHandle]); // what the wallet may read
const proof = await decryption.provePublicValues(handles); // values and KMS proof for a finalize call
decryption.dispose();
```

`account` is a viem local account of the wallet whose values are read; it signs the decryption permit without a prompt, so it is the player's wallet and never a session key. Sepolia uses the Node relayer of the Zama SDK and the local node its cleartext relayer. The permit stays in memory for the life of the process. Both calls ask again for about 45 seconds while a handle a transaction has just written is still being computed.

## Hosting

The client is a static site on Vercel ([ADR 0002](docs/adr/0002-hosting.md)). `apps/web/vercel.json` holds the build, the single page app fallback, and the response headers.

To deploy it:

1. Import the repository into Vercel and set the Root Directory to `apps/web`. Keep "Include files outside the root directory in the Build Step" on (the default): the build needs the whole workspace.
2. Add the environment variables `ENABLE_EXPERIMENTAL_COREPACK=1` (Vercel then installs with the pnpm version of the `packageManager` field), `VITE_DEFAULT_SEASON` (`live` or `showcase`), and, if you have a private endpoint, `VITE_SEPOLIA_RPC_URL`.
3. Deploy. A production build lists the Sepolia seasons recorded in `packages/contracts/deployments/sepolia/`, so deploy after a season deployment file is committed.

The optional hybrid helper backend (public event index, opt-in sync across devices, daily keep-alive) runs on Supabase ([ADR 0024](docs/adr/0024-hybrid-supabase.md)). Set it up with [docs/runbooks/supabase.md](docs/runbooks/supabase.md), then add `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE`, `SUPABASE_URL`, and `SUPABASE_PUBLISHABLE` to the Vercel project. Without them the game reads everything from the chain, as before.

The build runs `pnpm install --frozen-lockfile`, then `turbo run build --filter=@deeppull/web` from the repository root. It uses Node.js 24 (`engines` in `apps/web/package.json`) and never installs with a pnpm other than the `packageManager` version (see Dependency policy).

| Path          | Headers                                                                                                                                                                           |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| every path    | `Content-Security-Policy: frame-ancestors 'none'; base-uri 'self'; object-src 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` |
| `/immutable/` | also `Cache-Control: public, max-age=31536000, immutable`                                                                                                                         |

- **No cross origin isolation.** The Zama SDK needs no response header. Its docs call `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` a performance setting for multi-threaded encryption, and Deep Pull encrypts nothing in the browser. Those headers would break wallets that sign in a popup and block cross-origin assets. The browser console may show the SDK's warning about threads; it is harmless.
- **No framing.** The session key sends moves without a confirmation, so no other site may show the game in a frame.
- **Long cache for hashed files only.** Vite writes every content-hashed file to `dist/immutable/`. Models and audio in `public/assets/` carry no hash and are revalidated.

`vite preview` sends the same headers, read from `vercel.json`; the dev server sends none of them. To check a production build locally:

```powershell
pnpm build
pnpm --filter @deeppull/web preview   # http://localhost:4173
```

Before the hosting goes live, check under these headers, on `vite preview` and then on the Vercel preview deployment, with a wallet extension on Sepolia: connect the wallet, register with a session key, sign the decryption permit, read the decrypted balance, and play one cast without a wallet popup. In the browser console, `self.crossOriginIsolated` is `false`.

## Continuous integration

`.github/workflows/ci.yml` runs on every pull request, on every push to `main`, and on demand. It runs on `windows-latest` and `ubuntu-latest`:

```powershell
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm build
pnpm test
```

- Node.js comes from `.nvmrc` and pnpm from the `packageManager` field. The pnpm store and the Solidity compiler that Hardhat downloads are cached between runs.
- The workflow can only read the repository (`permissions: contents: read`). A new push to a pull request cancels the run it supersedes.
- Every action is pinned to a full commit SHA, with its tag in a comment. To move to a new tag, read its commit with `git ls-remote https://github.com/<owner>/<action> refs/tags/<tag> refs/tags/<tag>^{}`, take the `^{}` line when there is one (an annotated tag), and wait until the release is at least seven days old.

## Demo bot

`@deeppull/demo-bot` plays the demo and judge wallets of PRD section 18.3 to a target stage (`rope`, `heavyTruck`, `craneDetector3`) through the same contract functions as any player. It waits for arrival and the minimum cast interval like a player, decrypts only its own wallet's values, and logs addresses and transaction hashes, never a key or a decrypted value. Its policy reuses the lake rating of `@deeppull/economy-sim`.

```powershell
# fill in BOT_PRIVATE_KEYS and BOT_TARGETS in the root .env first
pnpm --filter @deeppull/demo-bot status                     # public state of every wallet
pnpm --filter @deeppull/demo-bot start                      # play every wallet to its stage
pnpm --filter @deeppull/demo-bot start --fast-forward       # local node only: skip waits
```

The full procedure, from creating and funding the wallets to forming the judge links, is in [docs/runbooks/demo-wallets.md](docs/runbooks/demo-wallets.md).

## Season operations

`@deeppull/season-ops` holds the scripts that decrypt outside the browser; `@deeppull/contracts` runs them through wrappers that take the secrets from the Hardhat keystore and pass them to the script in its environment only (ADR 0005).

```powershell
pnpm --filter @deeppull/contracts reveal:showcase                  # reveal a season after it ends; run again until complete
pnpm --filter @deeppull/contracts reveal:live
pnpm --filter @deeppull/contracts test:sepolia --game <address>    # smoke test on a short season, writes packages/contracts/SEPOLIA.md
pnpm --filter @deeppull/contracts reveal:local --season dev        # rehearsals on the local node
pnpm --filter @deeppull/contracts smoke:local --season dev --fast-clock
```

The reveal reads the chain first and sends only the missing steps, so it resumes after any failure, and a step somebody else finished counts as done. The scripts sign with a separate season operations wallet (`SEASON_OPS_PRIVATE_KEY` in the keystore), never with the deployer key, and print addresses, hashes, and counts only. Procedures: [docs/runbooks/season-reveal.md](docs/runbooks/season-reveal.md) and [docs/runbooks/sepolia-smoke.md](docs/runbooks/sepolia-smoke.md).

## Dependency policy

- Every dependency is pinned to an exact version and `pnpm-lock.yaml` is committed.
- pnpm does not resolve versions that were published less than seven days ago (`minimumReleaseAge` in `pnpm-workspace.yaml`).
- Dependency lifecycle scripts are disabled. Do not allow a build script without reviewing the package first.
- pnpm installs only with the `packageManager` version: pnpm 10 switches to it on its own, and any pnpm that does not stops instead of installing (`package-manager-strict-version` in `.npmrc`). An older pnpm would run lifecycle scripts.

## Windows notes

- Enable long paths once, from an administrator shell: `git config --system core.longpaths true`.
- Line endings are LF everywhere (`.gitattributes`). Do not commit CRLF.
- The repository may live under a path that contains spaces. Scripts resolve paths with `node:path` and `fileURLToPath`, never with string concatenation.
