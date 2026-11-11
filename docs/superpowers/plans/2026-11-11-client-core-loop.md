# Client Core Loop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A browser client that plays the core loop against a season instance: connect a wallet, register with a session key, travel, cast, sell, and buy, with every confidential value decrypted only for its player and every waiting time shown as part of the game.

**Architecture:** Three new workspaces from the layout of `CLAUDE.md` section 2.1. `@deeppull/fhe-client` owns everything that knows the Zama SDK and the contract: the generated ABI, the season instances, the chain presets, and the config factory. `@deeppull/ui` holds presentational React primitives with no game or chain knowledge. `@deeppull/web` is the Vite application: providers and season selection in `app/`, typed transaction state machines and the session account in `chain/`, the decrypted player view in `state/`, DOM screens in `screens/`, and React Three Fiber scenes that read the transaction state but hold no logic.

**Tech Stack:** React 19.1.10, Vite 8.3.5, React Three Fiber 9.8.2, drei 10.7.9, three 0.187.0, wagmi 3.7.11, viem 2.55.19, TanStack Query 5.105.3, Zustand 5.0.16, `@zama-fhe/sdk` and `@zama-fhe/react-sdk` 3.7.1, Vitest 5.1.0 with happy-dom 21.0.4 and Testing Library 16.3.3. Every version is at least seven days old and passed the denylist check on November 11, 2026.

**Spec:** `docs/PRD.md` sections 8.1 to 8.8, 13, and 14; `CLAUDE.md` sections 2.3, 3.3, 5, and 9; the installed type declarations of `@zama-fhe/sdk` 3.7.1.

## Scope

In: the three workspaces, the generated ABI and season instances, the local development chain, the transaction state machine, the session account, the screens of the core loop (connect and register, HUD, map and travel, fishing panel, merchant, workshop), a first lake scene, and unit tests.

Out, for the following plans: containers, detector, maps, missions, cosmetics, museum, the reveal and verification pages, the knowledge layer, driving and the open world, animals and weather, audio, the tutorial, Playwright end to end tests on Sepolia.

## Global Constraints

- `CLAUDE.md` section 9 in full. Gameplay transactions are sent by the session key without a wallet popup; wallet popups only for `register`, `setSession`, the decryption permit, and gas top ups. Decrypted values live in memory and in the SDK credential store, never in `localStorage`, IndexedDB, analytics, or logs.
- Only `@zama-fhe/sdk` and `@zama-fhe/react-sdk` talk to the protocol. No import of `@fhevm/sdk` or `@zama-fhe/relayer-sdk` in any client workspace.
- Contract addresses come from `packages/contracts/deployments/<network>/<season>.json` through `@deeppull/fhe-client`, never from environment variables.
- R3F components hold no business logic. Chain code never imports from scenes.
- Game numbers come from `@deeppull/game-data`.
- New dependencies follow the supply chain procedure: exact pins, lockfile only resolution, denylist check, frozen install, guarded directories unchanged.
- Work happens on the branch `feat/client-core-loop`, one commit per task, fast forwarded into `main` after the last task.

## Design rulings

1. **Two kinds of chain.** A season instance is on Sepolia (relayer `web()`, the `sepolia` preset of the SDK) or on a local Hardhat node (relayer `cleartext()`, the `hardhat` preset). The local node is a development and test target only; the build for production lists Sepolia alone.
2. **The ABI is generated**, not copied: the codegen of `@deeppull/fhe-client` reads the artifact that `@deeppull/contracts` exports and writes a `const` ABI, so viem infers every call. The same codegen turns the deployment files into typed season instances. Generated files are not committed.
3. **Two senders.** wagmi carries the player's wallet: `register`, `setSession`, the permit signature. A viem local account from IndexedDB is the session key and sends everything else through the public RPC. The Zama config is built on wagmi, so the decryption permit always belongs to the wallet.
4. **One state machine for every transaction**, pure and unit tested: `idle`, `preparing`, `awaitingSignature`, `pending`, `confirmed`, `decrypting`, `done`, `failed`. Scenes and screens subscribe to it; it knows nothing about React.
5. **A two step purchase is one action.** The pending purchase is public contract state, so a reload finds it and resumes with the public decryption and `finalizePurchase`.
6. **The first scene is a lake**, flat shaded and built from primitives, with the magnet line driven by the transaction state. Real assets replace the primitives in the asset plan.

## Review Focus

1. **A decrypted value that outlives memory.** Nothing confidential in `localStorage`, IndexedDB, URLs, or logs; the store is cleared when the account, the chain, or the season changes.
2. **A wallet popup during play.** Only the four allowed actions may reach the wallet.
3. **A session key with more power than play.** It never signs a permit and never holds more than gas money.
4. **A value shown for the wrong player.** Presence shows public facts only.
5. **A transaction that hangs the interface.** Every state has an exit, and a failure names what the player can do.

---

### Task 1: Workspace scaffold

**Files:**

- Create: `packages/config/tsconfig/react.json`, `packages/config/tsconfig/vite.json`, `packages/config/eslint/react.mjs`
- Create: `packages/fhe-client/**`, `packages/ui/**`, `apps/web/**` with package manifest, TypeScript, ESLint, and Vitest configuration, and one tested module each
- Modify: `packages/config/package.json`, `pnpm-lock.yaml`, `turbo.json` if needed, `README.md`

- [ ] **Step 1:** Manifests, lockfile, denylist check, frozen install.
- [ ] **Step 2:** Presets and the skeleton of each workspace; `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test` exit 0.
- [ ] **Step 3: Commit** `chore(web): scaffold the client workspaces`.

### Task 2: Contract bindings and season instances

**Files:**

- Create: `packages/fhe-client/src/codegen/**`, `src/chains.ts`, `src/seasons.ts`, `src/zama-config.ts`, `src/index.ts`, tests
- Modify: `packages/contracts/package.json` (export the artifact and the deployments), `packages/fhe-client/turbo.json`

**Interfaces:**

- Produces `deepPullGameAbi`, `SeasonInstance`, `seasonInstances`, `getSeasonInstance(name)`, `gameChain(instance)`, `createGameZamaConfig(wagmiConfig, instance)`.

- [ ] **Step 1:** Failing tests for the codegen and the season lookup.
- [ ] **Step 2:** Implement; wire `codegen` before `build` in Turborepo.
- [ ] **Step 3: Commit** `feat(fhe-client): generate contract bindings and season instances`.

### Task 3: UI primitives

**Files:**

- Create: `packages/ui/src/**` (tokens, `Panel`, `Button`, `Card`, `Meter`, `Badge`, `Spinner`, `Notice`), tests

- [ ] **Step 1:** Failing component tests.
- [ ] **Step 2:** Implement with one stylesheet of design tokens.
- [ ] **Step 3: Commit** `feat(ui): add the shared interface primitives`.

### Task 4: Chain layer

**Files:**

- Create: `apps/web/src/chain/transaction-machine.ts`, `session-account.ts`, `game-client.ts`, `errors.ts`, tests in `apps/web/src/chain/`

**Interfaces:**

- Produces `createTransactionMachine()`, `TransactionState`, `loadSessionAccount()`, `createSessionAccount()`, `gameClient(instance)` with typed reads and session key writes, and `describeRevert(error)`.

- [ ] **Step 1:** Failing tests for every transition of the machine and for the revert messages.
- [ ] **Step 2:** Implement.
- [ ] **Step 3: Commit** `feat(web): add the transaction state machine and the session account`.

### Task 5: Application shell

**Files:**

- Create: `apps/web/src/app/**` (providers, season selection, error boundary), `apps/web/src/state/**`, `apps/web/src/screens/connect/**`, `apps/web/src/screens/hud/**`

- [ ] **Step 1:** Providers and the season instance; connect, register with a session key, the permit gate, the HUD with the decrypted balance.
- [ ] **Step 2:** Tests for the stores and the screens that hold logic.
- [ ] **Step 3: Commit** `feat(web): add the application shell, registration, and the HUD`.

### Task 6: Core loop screens and the lake scene

**Files:**

- Create: `apps/web/src/screens/map/**`, `screens/fishing/**`, `screens/merchant/**`, `screens/workshop/**`, `apps/web/src/scenes/lake/**`, `apps/web/src/systems/fishing-flow.ts`

- [ ] **Step 1:** Travel with the arrival countdown; the cell grid, the cast, and the decrypted result; selling; the two step purchase with resume.
- [ ] **Step 2:** The lake scene driven by the transaction state.
- [ ] **Step 3: Commit** `feat(web): add travel, casting, selling, and purchases`.

### Task 7: Local chain, browser check, documentation

**Files:**

- Create: `packages/contracts/tasks/**` or scripts for a local season, `apps/web/.env.example`
- Modify: `README.md`, `docs/PRD.md` where behavior was settled

- [ ] **Step 1:** One command that starts a local node with a deployed season and writes its deployment file.
- [ ] **Step 2:** Play the core loop in a browser against the local node; record what was verified.
- [ ] **Step 3:** `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test` exit 0 from the root.
- [ ] **Step 4: Commit** `feat(web): add the local season and document the client`.
