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
pnpm build
pnpm test
```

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

## Repository layout

This is a pnpm workspace monorepo orchestrated by Turborepo. The full target layout is described in `CLAUDE.md` section 2; workspaces are added as the plans in `docs/superpowers/plans` are carried out.

| Workspace             | Package                 | Purpose                                                                         |
| --------------------- | ----------------------- | ------------------------------------------------------------------------------- |
| `packages/config`     | `@deeppull/config`      | Shared TypeScript, ESLint, and Prettier presets and the repository text check   |
| `packages/game-data`  | `@deeppull/game-data`   | Single source of truth for items, lakes, odds, prices, and the generated tables |
| `tools/economy-sim`   | `@deeppull/economy-sim` | Economy simulator: per cast analytics and the progression of PRD section 9      |
| `packages/contracts`  | `@deeppull/contracts`   | Season contracts on the Zama Protocol (FHEVM), built and tested with Hardhat 3  |
| `packages/fhe-client` | `@deeppull/fhe-client`  | Zama SDK configuration, networks, contract bindings, and season instances       |
| `packages/ui`         | `@deeppull/ui`          | Shared React interface primitives and the design tokens                         |
| `apps/web`            | `@deeppull/web`         | The game client: Vite, React, and React Three Fiber                             |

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

`packages/contracts/ignition/modules/DeepPullGame.ts` deploys a season: the nine libraries, the game, and the 12 lake zone tables. Its parameters are `seasonStart` and `seasonEnd` in Unix seconds and `playerCap`, under the module name `DeepPullGame`:

```powershell
pnpm --filter @deeppull/contracts exec hardhat ignition deploy ignition/modules/DeepPullGame.ts --network sepolia --parameters <file>
```

Sepolia needs `SEPOLIA_RPC_URL` and `SEPOLIA_PRIVATE_KEY` in the Hardhat keystore: `pnpm --filter @deeppull/contracts exec hardhat keystore set <NAME>`. The season scripts and runbooks that wrap this command are not written yet.

## Client

`@deeppull/web` is the game client: Vite, React, and React Three Fiber. `@deeppull/fhe-client` gives it the contract ABI, the season instances recorded in `packages/contracts/deployments`, the network presets of the Zama SDK, and the decryption hooks. `@deeppull/ui` holds its interface primitives.

Every system of the contracts has its screen: connect a wallet, register with a session key, sign the decryption permit, travel, cast, sell, and buy; open containers, scan with the detector, and use treasure maps; claim daily missions on the notice board and follow the public feed; buy and wear cosmetics; register finds at the museum and climb the Curator and Progress boards; read the journal and earn badges; manage the session key in the settings; and, after the season, reveal the scores and every cast, read the Tycoon board, and verify any cast in the browser and on chain. The fishing grid shows what the player privately learned: stuck objects with their weight range, detector signals with their age, and treasure cells. The open world (driving, animals, weather), the 3D assets, and audio come with the next plans.

### Interface

The interface follows `docs/adr/0004-ui-direction.md` and `docs/style-guide-ui.md`. `@deeppull/ui` holds the tokens (`src/styles.css`), the self hosted typeface (Barlow Semi Condensed, 500 and 700), the icon set (`src/icons/`, decorative unless given a `title`), and the primitives:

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

### A local season

```powershell
pnpm dev:local   # terminal 1: Hardhat node, development season, rebuilt client bindings
pnpm dev         # terminal 2: the client at http://localhost:5173
```

`pnpm dev:local` starts a Hardhat node with the cleartext FHEVM stack, deploys a 30 day season with 32 places, writes `packages/contracts/deployments/localhost/dev.json`, rebuilds `@deeppull/fhe-client` so the client finds the season, and keeps the node running until Ctrl+C. Add `--verbose` to see every request the node serves. To deploy to a node that already runs, use `pnpm --filter @deeppull/contracts deploy:local`.

`pnpm dev:local --controls` deploys the season as the test harness instead, whose setters give a registered test wallet coins or treasure maps, so every screen can be reached without playing up to it:

```powershell
$env:GRANT_COINS = '20000'; $env:GRANT_MAPS = '2'
pnpm --filter @deeppull/contracts local:grant   # GRANT_WALLET defaults to the local test wallet
```

The setters have no access control: the harness is for the local node only. Granted maps have no `ContainerOpened` event behind them, so the client cannot place the treasure cells they lead to and hides those marks.

The local node encrypts nothing, and the client says so in its header. It is a development and test target only: a production build of the client lists the seasons on Sepolia and nothing else. The client offers the local test wallet (Hardhat account 1), so no browser extension is needed. The test wallet keeps its connection in memory: connect it again after a reload, and after `dev:local` has rebuilt the client bindings. A new node forgets every season, so after a restart the test wallet registers again.

### What the client keeps to

- The wallet signs `register`, `setSession`, the decryption permit, and gas top ups. A session key in the browser (IndexedDB) sends every other move, holds gas money only, and never receives a decryption right.
- Decrypted values stay in memory. The Zama SDK keeps its permit and its decrypt cache in memory too, so every visit asks for one permit signature, and only when the player presses the button for it.
- A purchase is one action with one progress indicator. A purchase that was left between its two steps is found on chain and finished at the next load.

### Sepolia

Copy `apps/web/.env.example` to `apps/web/.env.local` and set `VITE_SEPOLIA_RPC_URL` (empty: the public endpoint of the SDK preset) and `VITE_DEFAULT_SEASON` (`live` or `showcase`). The client opens a Sepolia season once its deployment file exists under `packages/contracts/deployments/sepolia/`.

## Dependency policy

- Every dependency is pinned to an exact version and `pnpm-lock.yaml` is committed.
- pnpm does not resolve versions that were published less than seven days ago (`minimumReleaseAge` in `pnpm-workspace.yaml`).
- Dependency lifecycle scripts are disabled. Do not allow a build script without reviewing the package first.

## Windows notes

- Enable long paths once, from an administrator shell: `git config --system core.longpaths true`.
- Line endings are LF everywhere (`.gitattributes`). Do not commit CRLF.
- The repository may live under a path that contains spaces. Scripts resolve paths with `node:path` and `fileURLToPath`, never with string concatenation.
