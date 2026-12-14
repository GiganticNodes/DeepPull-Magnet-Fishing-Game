# CLAUDE.md

Operating manual for AI coding agents (Claude Code and others) working in this repository. Read this file fully before writing any code. The product specification lives in `docs/PRD.md` (version 2.0); this file defines how we build it.

---

## 1. Project at a glance

- **Product**: Deep Pull (working title), a confidential 3D magnet fishing game that runs in the browser.
- **Competition**: Zama Developer Program Mainnet Season 5, Confidential Gaming. Submission deadline: **December 14, 2026, 23:59 AOE**. Internal target: December 14 (ADR 0023).
- **Core idea**: the contents of every lakebed cell, every catch, every container roll, every detector signal, and every coin balance are encrypted with FHE on the Zama Protocol. Players only learn what their own actions earn them. The game would break if this state were public.
- **Players**: 3 to 8 concurrent players per season instance, 32 registered at most. Three lakes are private per player; Quarry Lake is one shared lakebed.
- **Network**: Ethereum Sepolia testnet with the Zama Protocol (FHEVM). One immutable contract instance per season.
- **Development OS**: Windows. Every script, path, and tool choice must work on Windows (PowerShell) first.

Quality bar: production grade. Complete features, clean architecture, tests, documentation, performance budgets, and security. Do not build throwaway versions, placeholder systems, or "simplified first pass" implementations of specified features.

### 1.1 Competition rules (official)

These come from the two official pages of the program, read on December 14, 2026: the announcement (https://www.zama.org/post/zama-developer-program-mainnet-season-5-confidential-gaming) and the submission form (https://forms.zama.org/zama-developer-program-mainnet-season-5-confidential-gaming). They outrank every other rule in this file. When a rule here and those pages disagree, the pages win: read them again and stop and ask the developer.

**Challenge.** Build "a confidential game that wouldn't be possible on a fully transparent blockchain", "a game that only works because its state can stay encrypted, and that people actually want to play". "FHE working is the entry ticket, not the goal: we are looking for games that are fun."

**Requirements.**

1. A functioning game built on the Zama Protocol and deployed on Sepolia testnet.
2. Smart contract and frontend code base.
3. A working demo deployed on a website.
4. Clear documentation.
5. A 3-minute video pitch. Real-person pitch only: AI-generated video or voice will not be considered.
6. A thread or article published on X introducing the project.

**Deadline.** December 14, 2026, 23:59 AOE (December 15, 18:59 WIB).

**Judging criteria.**

| Criterion | Question the judges ask |
|---|---|
| Gameplay and UX | Is the game fun and intuitive? Does it make working with encrypted state feel simple? |
| Confidentiality design | What stays encrypted, and does it matter? Would the game break if the state were public? |
| Fairness | Where the game involves chance, is randomness generated onchain and can players verify the outcome? |
| Functionality | Does the game work end to end on Sepolia? Can a full round be played and verified? |
| Demo quality | How effectively does the 3-minute video communicate the game? |
| Code quality | Is the code clean, well tested, and documented? |

**Rewards.** 5,000 cUSDT across up to 3 winners: 2,500, 1,500, and 1,000 cUSDT. The distribution may be adjusted based on the quality of submissions.

**What the pages do not say.** They do not forbid off-chain components: a backend, a server, or a database is allowed by the program. What the judging criteria require is that confidential state stays encrypted on chain and that randomness is generated on chain and verifiable by players. Any off-chain component must therefore never hold, decrypt, or decide confidential state or chance, or it costs the confidentiality and fairness criteria.

---

## 2. Monorepo rules (mandatory)

This repository is a **pnpm workspace monorepo orchestrated by Turborepo**. Every new file must live in the correct workspace. Never create ad hoc folders at the root. This applies to every agent and every task, including one file fixes and experiments.

### 2.1 Layout

```
deep-pull/
├── CLAUDE.md                     This file
├── README.md                     Public project overview and setup
├── CREDITS.md                    Every third party asset, its source URL, and license
├── package.json                  Root scripts only, no runtime dependencies
├── pnpm-workspace.yaml           apps/*, packages/*, tools/*
├── turbo.json                    Task graph (section 2.5)
├── .npmrc                        pnpm settings (section 2.4)
├── .env.example                  Template of the single git ignored root .env (section 5)
├── .nvmrc                        Node.js major version (24)
├── .gitattributes                Forces LF line endings
├── .editorconfig
├── .github/
│   └── workflows/                CI: lint, typecheck, test on windows-latest and ubuntu-latest
├── docs/
│   ├── PRD.md                    Product requirements (source of truth for scope and numbers)
│   ├── adr/                      Architecture decision records, one file per decision
│   ├── runbooks/                 Season deployment, reveal, and publish procedures
│   └── style-guide-3d.md         Palette, poly budgets, scale rules for assets
├── apps/
│   ├── web/                      Game client: Vite + React + PlayCanvas (ADR 0010)
│   └── backend/                  Optional Supabase helper backend: migrations, Edge Functions, cron (ADR 0024)
├── packages/
│   ├── contracts/                Solidity + FHEVM, Hardhat 3 (modeled on the official FHEVM Hardhat 3 example)
│   ├── game-data/                Single source of truth: items, lakes, odds, prices, upgrades, dialogue + codegen
│   ├── fhe-client/               Zama SDK configuration, typed contract bindings, season instances, React hooks
│   ├── ui/                       Shared React UI primitives (panels, buttons, cards, HUD widgets)
│   └── config/                   Shared tsconfig, ESLint, Prettier presets
├── tools/
│   ├── economy-sim/              TypeScript economy simulator that reads packages/game-data
│   │   └── reference/            Python reference simulation that produced the PRD numbers
│   ├── season-ops/               Season reveal and Sepolia smoke test, run through the contracts wrappers (ADR 0005)
│   ├── asset-pipeline/           glTF Transform compression, icon rendering, audio normalization
│   └── demo-bot/                 Scripted Sepolia player for demo wallets, judge wallets, and the showcase season
└── assets-src/
    ├── blender/                  One Blender Python (bpy) script per asset, plus shared style constants
    ├── audio/                    Raw ElevenLabs SFX and downloaded music, never shipped directly
    └── licenses/                 Proof of license for every third party file (page snapshot or notes)
```

### 2.2 Where new files go

| You are creating | Put it in |
|---|---|
| A Solidity contract, library, or interface | `packages/contracts/contracts/` (subfolders: `core/`, `logic/`, `libraries/`, `interfaces/`, `generated/`) |
| A contract test | `packages/contracts/test/` mirroring the contract path |
| A deployment module or maintenance task | `packages/contracts/ignition/modules/` or `packages/contracts/tasks/` |
| Measured HCU or gas numbers | `packages/contracts/HCU.md`, `packages/contracts/GAS.md` (written by the measurement tests), `packages/contracts/SEPOLIA.md` (written by `test:sepolia`) |
| Deployed addresses | `packages/contracts/deployments/sepolia/<season>.json` (committed) |
| Item, lake, odds, price, upgrade, fuel, mission, museum, or dialogue data | `packages/game-data/src/` (never hard code these anywhere else) |
| Generated Solidity tables or JSON from game data | Written by codegen into `packages/contracts/contracts/generated/` and `packages/game-data/dist/` only |
| Zama SDK setup, decryption hooks, contract bindings | `packages/fhe-client/src/` |
| Reusable UI component | `packages/ui/src/` |
| Game scene, system, store, or screen | `apps/web/src/` (see 2.3) |
| A Supabase migration, Edge Function, or backend test | `apps/backend/supabase/` (ADR 0024) |
| A shipped 3D model or audio file | Produced by `tools/asset-pipeline` into `apps/web/public/assets/` |
| A Blender modeling script | `assets-src/blender/<category>/<asset-name>.py` |
| A raw audio source | `assets-src/audio/<sfx or music>/` |
| A procedure for operating a season | `docs/runbooks/` |
| A new decision that changes architecture | `docs/adr/NNNN-title.md` |

### 2.3 `apps/web/src` structure

```
apps/web/src/
├── app/            Providers (wagmi, React Query, Zama), routing, error boundaries, season instance selection
├── engine/         PlayCanvas host, frame loop, cameras, Rapier physics, asset decoders, scene helpers (ADR 0010, see engine/PORTING.md)
├── scenes/         3D scenes: world, town, lakes, interiors (shop, workshop, museum)
├── entities/       Vehicles, player character, characters, animals, magnets, containers
├── systems/        Driving, fishing flow, day and night cycle, weather, audio manager, input, tutorial
├── chain/          Contract calls, transaction state machines, session account, event subscriptions, presence feed
├── cloud/          Optional Supabase helpers: shared client, opt-in sign-in, prefs sync, sealed cache (ADR 0024)
├── knowledge/      Private knowledge layer: stuck cells and strain bounds, detector signals, map cells, journal (memory only)
├── state/          Zustand stores (UI state and decrypted player view only)
├── screens/        DOM overlays: HUD, map and travel, fishing panel, inventory, counters, museum, notice board, journal, verification, settings, credits
├── assets/         Asset manifest and typed loaders (paths only, files live in public/assets)
└── lib/            Pure helpers with unit tests
```

### 2.4 Workspace rules

- Package names use the `@deeppull/` scope, for example `@deeppull/game-data`.
- Cross package imports go through package entry points only. Never import from another package's `src` with a relative path.
- Add dependencies to the workspace that uses them: `pnpm --filter @deeppull/web add <pkg>`. The root `package.json` holds only tooling.
- No duplicated logic between packages. If two workspaces need it, it belongs in a package.
- A new workspace requires an ADR in `docs/adr/` explaining why existing workspaces are not enough.
- The official FHEVM example project is built for npm. Hardhat 3 with the FHEVM plugin was verified under pnpm's default isolated `node_modules` (ADR 0001). If Hardhat ever fails to resolve its plugins or Solidity imports, set `node-linker=hoisted` in `.npmrc` and record it in an ADR. Do not work around resolution problems with relative paths into `node_modules`.

### 2.5 Task graph

`turbo.json` encodes this order; never bypass it by running a later step by hand against stale output.

```
@deeppull/game-data  codegen   ->  generated Solidity tables + JSON
@deeppull/contracts  build     ->  compile (needs codegen)
@deeppull/fhe-client build     ->  typed bindings + season instances (needs contracts build and deployments)
@deeppull/ui         build
@deeppull/web        build     ->  needs fhe-client, ui, game-data
@deeppull/economy-sim          ->  needs game-data
```

---

## 3. Tech stack

Versions below were checked on npm on November 11, 2026. Pin exact versions in `package.json` and commit `pnpm-lock.yaml`.

### 3.1 Tooling
- Node.js **24 LTS** (pinned in `.nvmrc`). On Windows use `nvm-windows` or `fnm`.
- pnpm (pinned through the `packageManager` field in the root `package.json`).
- Turborepo 2.x for task orchestration and caching.
- TypeScript **5.9.3 or a later 5.9.x** across all workspaces (wagmi 3 requires at least 5.9.3). TypeScript 7 is the current npm release; do not move to it until the Hardhat toolchain supports it.

### 3.2 Contracts (`packages/contracts`)
- Hardhat 3 with `@fhevm/hardhat-plugin-v3` 0.13.1, `@fhevm/solidity` 0.13.4, `@fhevm/sdk` 0.13.8, and `@nomicfoundation/hardhat-toolbox-viem` (viem, `node:test`, Hardhat Ignition, keystore, verify). The package is modeled on the official Hardhat 3 example in `zama-ai/fhevm-mocks` (branch `release/0.13.x`, folder `hardhat/v3/fhevm-hardhat-template`). Compiler: Solidity 0.8.27, optimizer on with 800 runs, EVM version cancun. The decision and its evidence are in `docs/adr/0001-hardhat-3-toolchain.md`.
- The library and the plugin follow the FHEVM version the testnet runs (v0.13 at the time of writing). Before changing these pins, check the Zama docs and the `zama-solidity` agent skill, run the full test suite, and record the decision in an ADR.
- The plugin's FHEVM helpers (encrypt, decrypt, HCU measurement) work on development networks only. Sepolia deployment goes through Hardhat Ignition; Sepolia smoke tests and bots send transactions with viem and decrypt through `@zama-fhe/sdk`.
- Source pragma `^0.8.24`. `DeepPullGame` inherits `ZamaEthereumConfig` from `@fhevm/solidity/config/ZamaConfig.sol`.
- OpenZeppelin Contracts for `Ownable2Step` and utilities.
- Secrets are Hardhat configuration variables (`SEPOLIA_RPC_URL`, `SEPOLIA_PRIVATE_KEY`, `ETHERSCAN_API_KEY`), set once with `pnpm --filter @deeppull/contracts exec hardhat keystore set <NAME>`. They are stored encrypted outside the repository.

### 3.3 Client (`apps/web`, `packages/fhe-client`, `packages/ui`)
- React 19, Vite (latest stable at scaffold time), PlayCanvas 2.24.3 with `@playcanvas/react` 0.11.7 (ADR 0010). React renders the DOM screens and composes the scene; everything between React and the engine lives in `apps/web/src/engine/`. three.js, React Three Fiber, and drei were removed: do not add them back.
- Physics: Rapier through `@dimforge/rapier3d-compat` 0.19.2, stepped by `apps/web/src/engine/physics/` (fixed 1/60 s step, ADR 0010). Vehicle control: Rapier `DynamicRayCastVehicleController` (ADR 0006).
- Wallet: wagmi 3 + viem 2. The session account is a viem local account (PRD section 13.4).
- FHE: **`@zama-fhe/sdk` and `@zama-fhe/react-sdk` 3.7.x**. `@zama-fhe/relayer-sdk` is deprecated and unsupported from November 6, 2026. Do not use it anywhere in the repository.
- Sepolia relayer URL: `https://relayer.testnet.zama.org` (from the SDK chain presets; do not hard code it, use the preset).
- State: Zustand 5. Server state and decryption caching: TanStack Query 5.
- Testing: Vitest for logic, Playwright for critical end to end flows.
- Hosting: Vercel or Netlify. The Zama SDK ships a web worker; check the SDK documentation for required response headers (cross origin isolation) and configure them in the hosting config inside `apps/web`. Verify that wallet connection still works with those headers before merging.

### 3.4 Assets and audio
- Blender (3.0 or newer) driven through the Blender MCP server (`mcp-for-blender`).
- `@gltf-transform/cli` 4.x for GLB optimization.
- FFmpeg for audio conversion and loudness normalization.
- ElevenLabs Sound Effects (paid plan) for SFX. Music only from CC0 sources (FreePD, Kenney Music Jingles, OpenGameArt filtered to CC0). Eleven Music output is not allowed in the game unless the account is on the Pro plan or higher.

---

## 4. Commands

Run everything from the repository root in PowerShell.

```powershell
pnpm install                         # install all workspaces
pnpm dev                             # web client against Sepolia (reads the root .env)
pnpm build                           # turbo build for all workspaces
pnpm test                            # turbo test for all workspaces
pnpm lint                            # ESLint, Prettier check, solhint
pnpm typecheck

pnpm --filter @deeppull/game-data codegen        # regenerate Solidity tables and JSON
pnpm --filter @deeppull/contracts test           # Hardhat tests on the FHEVM mock
pnpm --filter @deeppull/contracts test:budget    # HCU and gas measurement tests, rewrites HCU.md and GAS.md
pnpm --filter @deeppull/contracts test:sepolia --game <address>   # smoke test on a short Sepolia season, writes SEPOLIA.md
pnpm --filter @deeppull/contracts deploy:live      # deploy the live season instance to Sepolia
pnpm --filter @deeppull/contracts deploy:showcase  # deploy the 12 hour showcase season instance
pnpm --filter @deeppull/contracts reveal:showcase  # after it ends: reveal scores and records, publish scores
pnpm --filter @deeppull/contracts reveal:live      # the same for the live season; run again until it reports complete
pnpm --filter @deeppull/economy-sim start          # prints progression percentiles
pnpm --filter @deeppull/asset-pipeline build       # compress models, render icons, normalize audio
pnpm --filter @deeppull/demo-bot start             # plays demo and judge wallets (reads the root .env)

python tools/economy-sim/reference/economy_sim_reference.py   # reference numbers of PRD section 9
```

Every script name above must exist in the matching `package.json`. Root scripts must be cross platform: use Node scripts, `cross-env`, and `rimraf`. Never write Bash only commands into `package.json`.

---

## 5. Environment variables

The repository has one settings file: a git ignored `.env` at the repository root, created from the committed root `.env.example` (`Copy-Item .env.example .env`). No workspace keeps its own `.env`, `.env.local`, or `.env.example` (ADR 0012).

- Every consumer finds the root by walking up to `pnpm-workspace.yaml` through `@deeppull/config/env`, never with a fixed number of `..`. A variable set in the shell wins over the file, and an empty value means "not set".
- Each Node tool loads only the names it reads (the asset pipeline never holds a bot wallet key, the bot never holds the ElevenLabs key).
- Vite reads the root file (`envDir` in `apps/web/vite.config.ts`) and exposes only `VITE_` variables. Everything with that prefix is public. The `deeppull:client-env-guard` plugin stops the server and the build when the prefix is widened or a `VITE_` variable is named like a secret, and fails a build whose output holds the value of a secret from the file.
- Contract deployment secrets are not in `.env`: they stay Hardhat configuration variables in the encrypted keystore, outside the repository (section 3.2).

| Workspace | Variable | Purpose |
|---|---|---|
| `packages/contracts` | Hardhat configuration variables `SEPOLIA_RPC_URL`, `SEPOLIA_PRIVATE_KEY`, `ETHERSCAN_API_KEY` | Deployment, Sepolia tests, verification (section 3.2) |
| `packages/contracts` | Hardhat configuration variable `SEASON_OPS_PRIVATE_KEY` | The season operations wallet that sends the reveal and plays the smoke test; never the deployer key (ADR 0005) |
| `tools/season-ops` | `SEPOLIA_RPC_URL`, `SEASON_OPS_PRIVATE_KEY`, `LOCAL_RPC_URL` | Set by the wrapper scripts of `packages/contracts` from the keystore, in the environment of the script only; no `.env` file |
| `apps/web` | `VITE_SEPOLIA_RPC_URL` | RPC used by the session account and public reads |
| `apps/web` | `VITE_DEFAULT_SEASON` | `live` or `showcase` |
| `apps/web` | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE` | Optional Supabase project and its publishable key (public by design, ADR 0024); empty means the game reads only the chain |
| `apps/backend` | Supabase function secrets `SEPOLIA_RPC_URL` and the service role key | Set in the Supabase project, never in `.env` or the repository (docs/runbooks/supabase.md) |
| `tools/demo-bot` | `BOT_NETWORK`, `SEPOLIA_RPC_URL`, `LOCAL_RPC_URL`, `BOT_SEASON`, `BOT_PRIVATE_KEYS`, `BOT_TARGETS`, `BOT_FAST_FORWARD` | Demo and judge wallets (testnet only); root `.env`, see `docs/runbooks/demo-wallets.md` |
| `tools/asset-pipeline` | `BLENDER_PATH`, `FFMPEG_PATH`, `TOKTX_PATH`, `ELEVENLABS_API_KEY` | External tools and SFX generation; root `.env`, see `docs/runbooks/sfx-elevenlabs.md` |

Contract addresses are not environment variables. They come from `packages/contracts/deployments/sepolia/<season>.json` through `@deeppull/fhe-client`.

---

## 6. Windows development rules

- Line endings: `.gitattributes` sets `* text=auto eol=lf`. Do not commit CRLF.
- Paths: use `path.join` and `path.resolve` in Node code. Never hard code `/` or `\` separators in scripts.
- Enable long paths once, from an administrator shell: `git config --system core.longpaths true`.
- Environment variables go in the single root `.env` (section 5) or in Hardhat configuration variables, not in shell profiles.
- External tools are referenced through environment variables: `BLENDER_PATH`, `FFMPEG_PATH`, `TOKTX_PATH`.
- If a tool behaves differently on Windows, document the workaround in `README.md` under "Windows notes".
- CI runs on `windows-latest` as well as `ubuntu-latest`; a change is not done if it only passes on one.

---

## 7. FHE and smart contract rules

These rules exist because a single mistake leaks confidential state or bricks a transaction. Follow them exactly. Where this section and `docs/PRD.md` section 12 differ, stop and ask; do not pick one.

1. **Never branch on encrypted values.** `if`, `require`, and loops cannot read an `ebool`. Use `FHE.select` for every conditional on encrypted data. Branching on public state (cell generated, kit owned, lake, zone, tool class) is allowed.
2. **ACL follows the matrix, nothing else.** The table below (identical to PRD section 12.3) is the complete list of grants. Permissions belong to a handle, so re-apply them after every write. The most dangerous bug in this project is granting the player a cell roll or a record roll: it reveals the lakebed.

| Handle | `FHE.allowThis` | `FHE.allow(handle, playerWallet)` | `FHE.makePubliclyDecryptable` |
|---|---|---|---|
| Cell roll | Yes | Never | Never |
| Cast record roll | Yes | Never | After season end, in `revealRecords` |
| Cast record result | Yes | Yes | After season end |
| Cast record outcome | Yes | Yes | On `exhibit`, and after season end |
| Cast record content code | Yes | Yes | On `exhibit`, and after season end |
| Coins, cargo weight, cargo value, map count | Yes | Yes | Never |
| Lifetime earnings | Yes | Yes | After season end, in `revealScores` |
| Scan signals | Yes | Scanning player only | Never |
| Purchase success flag | Yes | No | At request time |
| Intermediate values | Not stored | Never | Never |

   Session keys never receive a grant. Handles are granted to the player's wallet address even when the session key sent the transaction.
3. **Constant work.** For a given public state, a function performs the same FHE operations whatever the encrypted values are. `cast` always draws the refill roll, always computes every flag, always writes a record. Never add an early return, a skipped operation, or a conditional write that depends on anything derived from a ciphertext. A test compares HCU and gas across all seven cast results.
4. **No sentinels inside encrypted ranges.** Do not reserve a roll value to mean "refill" or "empty". Use public flags or eager refill as specified.
5. **No plaintext leaks.** Events, revert messages, return values, and public storage must never contain confidential data or anything that deterministically reveals it. Every public effect of an encrypted condition goes through rule 8.
6. **Randomness** comes only from `FHE.randEuint8/16/32/64` inside transactions. Bounded variants require a power of two upper bound; for other ranges use `FHE.rem` with a scalar and document the bias. Never use `block.prevrandao`, timestamps, or hashes for game outcomes.
7. **Lookups use the select tree** of PRD section 12.4: one packed `euint64` outcome word, a balanced tree of scalar comparisons and selects, table data generated as constants, logic written once in `libraries/FheLookup.sol`. Do not write select chains, do not generate lookup code per table, and do not add a second lookup for a value that can be unpacked from the word.
8. **Public effects of encrypted conditions** use the two step reveal: mark the handle with `FHE.makePubliclyDecryptable`, decrypt it through the SDK, then finalize with a call that verifies the KMS proof using `FHE.checkSignatures(handlesList, abiEncodedCleartexts, decryptionProof)`. The finalize function builds `handlesList` from storage in a fixed order and never accepts handles from the caller. Finalize functions can be called by anyone and exactly once.
9. **Encrypted inputs.** No function in the current design takes encrypted input. If one is ever added, it arrives as `externalEuintXX` plus `bytes inputProof` and is converted with `FHE.fromExternal`. Never accept plaintext for anything the PRD marks as confidential.
10. **HCU budget.** Per transaction limits (total and sequential depth) and the budget rule of each function are in PRD section 12.7. Prefer wide, shallow circuits: trees over chains. Every function that performs FHE operations has a measurement test; measured values live in `packages/contracts/HCU.md`. If a function approaches its budget, split it into multiple transactions instead of removing features.
11. **Gas budget.** Every FHE operation is an EVM call and every stored handle costs ACL writes. Measured gas per function lives in `packages/contracts/GAS.md` (PRD section 12.8). Store as few handles per cast as the design allows; pack fields into one word instead of several handles.
12. **Saturating arithmetic.** Encrypted subtraction from a balance is wrapped with `FHE.select(FHE.ge(a, b), FHE.sub(a, b), zero)` so balances never underflow. Subtractions that are provably safe (for example the map counter after `hasMap`) still use a select on the condition.
13. **Public rules stay on chain.** Location, minimum travel time, fuel, tool class masks per lake, cable reach, cell cooldown, and the minimum interval between casts are checked in the contract. Never move one of these checks to the client "for convenience".
14. **Access control.** Gameplay functions resolve the player from `msg.sender`: the wallet itself, or the wallet whose active, unexpired session key is `msg.sender`. `register` and `setSession` accept the wallet only.
15. **No admin powers over outcomes.** The owner can pause and unpause new gameplay actions. The owner can never mint coins, read encrypted data, change odds or prices, or change a season. Pausing never blocks finalize, sell, or reveal functions. Contracts are not upgradeable; a new season is a new deployment.
16. **Generated tables only.** Odds, thresholds, outcome words, prices, distances, masks, and item codes in Solidity come from `contracts/generated/` produced by `@deeppull/game-data` codegen. Never edit generated files by hand.
17. **Contract size.** Large function bodies live in deployed libraries under `contracts/logic/` and run through `delegatecall`. Keep storage layout in `DeepPullGame` only.

Use the official Zama agent skills for FHEVM specifics. Install once in Claude Code:

```
/plugin marketplace add zama-ai/skills
/plugin install zama-protocol@zama-skills
```

The plugin provides `zama-protocol`, `zama-solidity`, and `zama-typescript`. Consult them before writing FHEVM contract code or SDK client code, because APIs change between releases.

---

## 8. Game data rules

- `packages/game-data` is the single source of truth for: item catalog and codes, weights, tiers, lakes, zones, tool class masks, distances, odds, container tables, prices, upgrade costs, fuel, penalties, cooldowns, intervals, detector levels, missions, museum points, cosmetics, and dialogue.
- All authored odds are integers over 256. Generated lake zone tables use 65,536 slots, largest remainder rounding, at least one slot per entry, and the entry order of PRD section 8.5.
- Codegen must fail the build if a lake could spawn an item its allowed tools cannot lift at magnet level 3, if any weight table does not sum to 256, or if an outcome word field overflows its bits.
- Any change to economy numbers requires running `tools/economy-sim` and pasting the new progression percentiles into the PR description. The TypeScript simulator must stay within 5% of `tools/economy-sim/reference/economy_sim_reference.py` for the baseline. Target medians are defined in PRD section 9.
- Item codes are stable once deployed. Add new items with new codes; never renumber.

---

## 9. Client rules

- Off chain systems: driving physics, camera, animals, weather, day and night cycle, audio, UI, journals, badges. These never touch the chain and never affect outcomes.
- On chain systems: registration and session, travel, casting, opening containers, selling, purchases, detector scans, map use, missions, museum, reveal.
- **Session account**: gameplay transactions are sent by the session key without a wallet popup. The key lives in IndexedDB, holds only gas money, and never receives decryption rights. Wallet popups are allowed only for `register`, `setSession`, the decryption permit, gas top ups, and the two signatures of the opt-in "Sync across devices" (Supabase sign-in and the sealed cache key, ADR 0024).
- **Judge links** carry a key in the URL fragment. Never log it, never send it to any server, never put it in a query string.
- The client never stores decrypted confidential values outside memory and the Zama SDK credential store. No decrypted data in `localStorage`, IndexedDB, analytics, or logs. The one exception is the sealed cache of ADR 0024: decrypted values sealed with AES-GCM under a key derived in memory from the wallet's own signature, stored in Supabase as ciphertext the server cannot read. The private knowledge layer (`apps/web/src/knowledge`) is rebuilt at load from the player's own decrypted records and scans plus public events.
- Every transaction goes through a typed state machine in `apps/web/src/chain/` with states: `idle`, `preparing`, `awaitingSignature`, `pending`, `confirmed`, `decrypting`, `done`, `failed`. `awaitingSignature` exists only for wallet transactions. The fishing animation is driven by these states so waiting feels like part of the game.
- Gate decryption behind an explicit user action using `useHasPermit` and `useGrantPermit` so the first wallet signature is never unsolicited. Decrypt player values with `useDecryptValues` and public reveal values with `useDecryptPublicValues`.
- Presence comes from public contract events only, read from the chain or from the Supabase index of those same events (ADR 0024). Never show a confidential value for another player.
- **Hybrid backend (ADR 0024).** Supabase is an optional helper: it indexes public events and stores opt-in player data (prefs, sealed cache) behind row level security. It never holds a decryption right, a cleartext confidential value, a session key, or a permit; it never draws randomness or decides an outcome; every gameplay action stays a transaction. The game must stay fully playable with the project missing or down: every cloud read falls back to the chain. Sign-in with the wallet is opt-in, from Settings, never asked on its own. These limits come from the judging criteria of section 1.1 (confidentiality design, fairness, functionality).
- Animal, weather, and character behavior must never depend on confidential game state. Client code is public; any coupling would leak lakebed contents.
- A two step purchase or exhibit is one action in the UI with one progress indicator. If the tab closes in between, the pending step is resumed at next load.
- Performance budgets from the PRD are enforced. Check them with the in game debug overlay before merging scene changes.

---

## 10. Asset rules

- Style: grounded realism (ADR 0007): real proportions, smooth shading with weighted normals, PBR materials from the shared material library, baked ambient occlusion in vertex colors, never flat faceting or cartoon looks. 1 Blender unit = 1 meter, Y up on export. Budgets, materials, LODs, rigs, and export settings are in `docs/style-guide-3d.md`; read it before modeling.
- Every custom asset is produced by a script in `assets-src/blender/`. Agents using the Blender MCP server must save the script, not only the `.blend` result. Re-running the script must reproduce the asset.
- Export GLB, then run `tools/asset-pipeline` (glTF Transform: dedup, prune, weld, quantize, Meshopt compression, KTX2 textures). Only pipeline output is committed under `apps/web/public/assets/`.
- Produce assets in the batch order of PRD section 15.4 (A, B, C). Do not start a later batch while an earlier one has missing assets.
- Third party assets: CC0 only by default (Poly Haven, ambientCG, Quaternius, Kenney, FreePD, Kenney Music Jingles, OpenGameArt filtered to CC0). Cartoon style packs are used as base meshes only, re shaded and re textured to ADR 0007. Any other license needs an ADR. Never use assets whose license forbids redistributing source files, because this repository is public.
- Record every third party file in `CREDITS.md` and store license proof in `assets-src/licenses/`.
- AI generated meshes (Hyper3D Rodin, Hunyuan3D via Blender MCP) are allowed only after their license terms are confirmed and recorded, and only after retopology to the poly budget.
- Audio: SFX exported as MP3 at 44.1 kHz; music as MP3. Normalize with FFmpeg `loudnorm` (music around -16 LUFS integrated, SFX peaks at or below -1 dBTP).

### Blender MCP setup (Windows)

```powershell
winget install --id=astral-sh.uv -e      # then open a new terminal
uvx mcp-for-blender install-addon         # then enable "Interface: MCP for Blender" in Blender preferences
claude mcp add blender uvx mcp-for-blender
```

In Blender press `N`, open the MCP for Blender tab, and click Start MCP Server. Save the `.blend` file before every MCP session because the server executes arbitrary Python. Keep the server on localhost. Run only one MCP client at a time.

---

## 11. Language and writing rules

- Everything committed to this repository is written in **native level English**: code, identifiers, comments, commit messages, docs, UI text, item names, and dialogue.
- Chat replies to the developer may follow the developer's language (the developer usually writes in Indonesian).
- Do not use the em dash character in any text, UI copy, or documentation. Use a colon, comma, or parentheses instead.
- UI copy is short, friendly, and consistent with the item and tier names in `packages/game-data`.

---

## 12. Code conventions

- TypeScript `strict: true`, no `any`, no non null assertions without a comment explaining why.
- React: function components, hooks, no class components. Keep scene and entity components free of business logic; logic lives in `systems/`, `chain/`, and `knowledge/`.
- Solidity: NatSpec on every external function, custom errors instead of revert strings, checks then effects then interactions, events for every public state change.
- Naming: `PascalCase` components and contracts, `camelCase` functions and variables, `SCREAMING_SNAKE_CASE` constants, kebab case file names except React components.
- Formatting: Prettier (TS, JSON, MD) and `prettier-plugin-solidity`. Lint must pass before commit.

---

## 13. Testing and definition of done

A task is done only when all of these are true:

1. Code lives in the correct workspace and follows section 2.
2. `pnpm lint`, `pnpm typecheck`, and `pnpm test` pass on Windows.
3. Contract changes include mock tests for success paths, failure paths, the ACL matrix (the player can decrypt what the matrix allows; other accounts, session keys, and nobody at all for rolls), constant work, HCU, and gas. `HCU.md` and `GAS.md` are regenerated.
4. Any new way to earn coins, skip time, or learn hidden state has an exploit regression test (PRD section 12.9 lists the existing ones).
5. Economy changes include an updated simulation result.
6. User facing features work end to end on Sepolia with the session key (no wallet popup during play) and are verified in the browser.
7. New assets are compressed, listed in the asset manifest, and credited.
8. `docs/PRD.md` is updated if behavior or numbers changed.

---

## 14. Security and secrets

- Never commit private keys, mnemonics, RPC keys, or API keys. Use Hardhat configuration variables and the single root `.env` (listed in `.gitignore`), and keep its template in the root `.env.example` (section 5).
- The deployer key is used only for deployment and pause. It has no power over outcomes (section 7 rule 15).
- Demo and judge wallets are separate from the deployer, hold testnet ETH only, and their keys are shared only through the submission form.
- A session key can only play the game for its wallet. Treat a leaked session key as a nuisance, not a breach, and keep it that way: never give session keys any other capability.
- Dependencies are pinned. Review new dependencies for license and maintenance status before adding them.

---

## 15. Git workflow and CI

- Branches: `feat/<area>-<short-name>`, `fix/<area>-<short-name>`, `chore/...`, `docs/...`.
- Conventional Commits: `feat(contracts): add container opening`.
- Small pull requests scoped to one workspace where possible.
- Never force push to `main`.
- CI (GitHub Actions) runs `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, and `pnpm test` on `windows-latest` and `ubuntu-latest`. A red pipeline blocks merging.

---

## 16. Deployment and season operations

- A season is one deployment of `DeepPullGame` with its start, end, and player cap fixed in the constructor. Deploy scripts write `packages/contracts/deployments/sepolia/<season>.json` and verify the contracts on Etherscan.
- Two instances exist for the submission: `showcase` (12 hours, finished and fully revealed before submission, ADR 0023) and `live` (30 days). Dates are in PRD section 17.
- After deploying, run the lake table initialization, then `pnpm build` so `@deeppull/fhe-client` picks up the new addresses.
- After a season ends, follow `docs/runbooks/season-reveal.md`: `revealScores`, public decryption, `publishScores`, then `revealRecords` in batches for every player. Anyone can run these; the runbook exists so they are not forgotten.
- Never redeploy a season instance to change rules. A rule change means a new season and an ADR.

---

## 17. How agents work in this repository

- Start every session by reading `docs/STATUS.md` (current state, how to run, open items), then read only the files the task needs. When a task changes what it says, update it in the same commit.
- The PRD is the source of truth for scope and numbers; this file is the source of truth for how to build. If they conflict, or if either conflicts with what the Zama skills or current docs say about the protocol, stop and ask the developer.
- Never weaken a rule in section 7 to make a test pass or a transaction fit. Report the measurement and propose a split instead.
- Never invent protocol facts (limits, prices, API names, addresses). Read them from the installed packages, the Zama skills, or the official docs, and cite where they came from in the ADR or PR.
- Record every measured value where the PRD asks for it (PRD section 21) and update the PRD estimates with the measurement.
- When a specified feature seems too expensive, find a cheaper circuit or split the transaction. Do not reduce the feature.

---

## 18. Build priority

Every feature in `docs/PRD.md` ships. When ordering work, keep the game playable end to end on Sepolia first (register with session key, travel, cast, sell, purchase), measure HCU and gas on that loop, then layer the remaining systems on top of a working loop. The milestone plan in PRD section 17 defines the order, and PRD section 15.4 defines the asset order.
