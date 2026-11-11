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

- [x] **Step 1:** Manifests, lockfile, denylist check, frozen install.
- [x] **Step 2:** Presets and the skeleton of each workspace; `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test` exit 0.
- [x] **Step 3: Commit** `chore(web): scaffold the client workspaces`.

### Task 2: Contract bindings and season instances

**Files:**

- Create: `packages/fhe-client/src/codegen/**`, `src/chains.ts`, `src/seasons.ts`, `src/zama-config.ts`, `src/index.ts`, tests
- Modify: `packages/contracts/package.json` (export the artifact and the deployments), `packages/fhe-client/turbo.json`

**Interfaces:**

- Produces `deepPullGameAbi`, `SeasonInstance`, `seasonInstances`, `getSeasonInstance(name)`, `gameChain(instance)`, `createGameZamaConfig(wagmiConfig, instance)`.

- [x] **Step 1:** Failing tests for the codegen and the season lookup.
- [x] **Step 2:** Implement; wire `codegen` before `build` in Turborepo.
- [x] **Step 3: Commit** `feat(fhe-client): generate contract bindings and season instances`.

### Task 3: UI primitives

**Files:**

- Create: `packages/ui/src/**` (tokens, `Panel`, `Button`, `Card`, `Meter`, `Badge`, `Spinner`, `Notice`), tests

- [x] **Step 1:** Failing component tests.
- [x] **Step 2:** Implement with one stylesheet of design tokens.
- [x] **Step 3: Commit** `feat(ui): add the shared interface primitives`.

### Task 4: Chain layer

**Files:**

- Create: `apps/web/src/chain/transaction-machine.ts`, `session-account.ts`, `game-client.ts`, `errors.ts`, tests in `apps/web/src/chain/`

**Interfaces:**

- Produces `createTransactionMachine()`, `TransactionState`, `loadSessionAccount()`, `createSessionAccount()`, `gameClient(instance)` with typed reads and session key writes, and `describeRevert(error)`.

- [x] **Step 1:** Failing tests for every transition of the machine and for the revert messages.
- [x] **Step 2:** Implement.
- [x] **Step 3: Commit** `feat(web): add the transaction state machine and the session account`.

### Task 5: Application shell

**Files:**

- Create: `apps/web/src/app/**` (providers, season selection, error boundary), `apps/web/src/state/**`, `apps/web/src/screens/connect/**`, `apps/web/src/screens/hud/**`

- [x] **Step 1:** Providers and the season instance; connect, register with a session key, the permit gate, the HUD with the decrypted balance.
- [x] **Step 2:** Tests for the stores and the screens that hold logic.
- [x] **Step 3: Commit** `feat(web): add the application shell, registration, and the HUD`.

### Task 6: Core loop screens and the lake scene

**Files:**

- Create: `apps/web/src/screens/map/**`, `screens/fishing/**`, `screens/merchant/**`, `screens/workshop/**`, `apps/web/src/scenes/lake/**`, `apps/web/src/systems/fishing-flow.ts`

- [x] **Step 1:** Travel with the arrival countdown; the cell grid, the cast, and the decrypted result; selling; the two step purchase with resume.
- [x] **Step 2:** The lake scene driven by the transaction state.
- [x] **Step 3: Commit** `feat(web): add travel, casting, selling, and purchases`.

### Task 7: Local chain, browser check, documentation

**Files:**

- Create: `packages/contracts/tasks/**` or scripts for a local season, `apps/web/.env.example`
- Modify: `README.md`, `docs/PRD.md` where behavior was settled

- [x] **Step 1:** One command that starts a local node with a deployed season and writes its deployment file.
- [x] **Step 2:** Play the core loop in a browser against the local node; record what was verified.
- [x] **Step 3:** `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test` exit 0 from the root.
- [x] **Step 4: Commit** `feat(web): add the local season and document the client`.

---

## Execution notes

Executed inline on November 11, 2026 on the branch `feat/client-core-loop`, one or more commits per task, one per workspace. `pnpm lint`, `pnpm typecheck`, `pnpm build`, and `pnpm test` exit 0 from the root on Windows. CI has not run yet because the repository has no remote.

Deviations from the plan:

- **Local season tooling moved to Task 5.** The browser check of registration needed a deployed season, so `deploy:local` came with the application shell. Task 7 added the single command `pnpm dev:local`.
- **The domain of the local stack.** The `hardhat` chain preset of the Zama SDK 3.7.1 names a gateway chain id and EIP-712 verifying contracts that differ from the cleartext stack of `@fhevm/hardhat-plugin-v3` 0.13.1, so every local permit failed. `@deeppull/fhe-client` overrides those three fields for the local node with the constants of `LocalHostBootstrap.sol`.
- **SDK storage.** The SDK keeps its permit, transport keys, and decrypt cache in memory (`memoryStorage`): nothing decrypted outlives the page, and a new visit asks for one permit signature.
- **Decryption inside a transaction.** A cast result is decrypted with `sdk.decryption.decryptValues`, the call `useDecryptValues` wraps, because the transaction flow awaits it. Balances use `useDecryptValues`; the purchase flag uses `useDecryptPublicValues`.
- **The chain clock.** A local Hardhat node runs ahead of the wall clock (16 seconds on its latest block, 42 seconds on its pending block when measured), so countdowns measured with the browser clock were off by up to a minute. The client keeps its own estimate: the pending block on a local node, the soonest seen block on a real network.
- **`resume` event.** The transaction machine gained a `resume` step from `preparing` to `confirmed`, so that a purchase left between its two steps resumes through the same states.
- **No drei in the first scene.** The lake scene is built from three primitives only; drei stays a dependency for the scenes of the world plan.

Verified in the browser against a local node started with `pnpm dev:local`: connect with the local test wallet, register with a session key and gas money, the session key found again after a reload, the permit, the decrypted balance, travel with a countdown that matches the minimum travel time, casts with empty, stuck, and caught results, the cooldown of a cast cell, the drive back, the sale of the cargo, a paid purchase, and a pending purchase requested outside the client that the client resumed and finalized as not paid.

Open after this plan:

- The "Return unused gas" action of PRD 13.4 belongs to the session key management of the settings screen.
- The HUD items of PRD 14 that depend on later systems: time of day, minimap, zone, detector charges, map count, and the transaction status chip.
- Response headers of the hosting platform for the SDK worker (PRD 21 item 7), and every check on Sepolia.
