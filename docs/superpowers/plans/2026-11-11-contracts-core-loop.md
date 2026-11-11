# Contracts Core Loop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship `packages/contracts` with the playable core loop of one season instance on the FHEVM mock: register with a session key, travel and tow, cast with the encrypted select tree, sell, and two step purchases, with ACL, constant work, HCU, and gas tests.

**Architecture:** `DeepPullGame` holds the storage and the external API and delegates large bodies to deployed libraries (`PlayerLogic`, `CastLogic`, `ShopLogic`) that receive one `GameTypes.State storage` reference. Table data comes from `@deeppull/game-data` codegen as packed `bytes` constants in the deployed library `LakeTables`; scalar game numbers come from the generated `Catalog`. The select tree reads leaf handles that are stored once per lake zone.

**Tech Stack:** Hardhat 3.21.2, `@fhevm/hardhat-plugin-v3` 0.13.1, `@fhevm/solidity` 0.13.4, `@fhevm/sdk` 0.13.8, `@nomicfoundation/hardhat-toolbox-viem` 5.0.7, viem 2.55.19, `@openzeppelin/contracts` 5.6.1, Solidity 0.8.27 (cancun, optimizer 800 runs), `node:test`.

**Spec:** `docs/PRD.md` sections 7, 8.1 to 8.5, 8.7, 8.8, 8.11, 12, and 21; `CLAUDE.md` section 7; `docs/adr/0001-hardhat-3-toolchain.md`.

## Scope

In: registration and session keys, travel, towing, fuel, cast with hazards and the public Bomb Disposal Kit branch, cast records, cargo, selling, purchases for every SKU family, pause, lake table initialization, generated tables, measurement files, the Ignition module.

Out, for the next contracts plan: `openContainer`, `scan`, `useTreasureMap`, missions, `equipCosmetic`, museum, the season reveal, `verifyRecord`. The storage structs of PRD 12.2 are declared in full now, so that plan adds logic and no layout.

## Global Constraints

- `CLAUDE.md` section 7 applies in full: no branch on a ciphertext, the ACL matrix and nothing else, constant work for a given public state, no sentinels, no plaintext leaks, randomness only from `FHE.randEuintN`, the select tree written once in `libraries/FheLookup.sol`, two step reveals with handles built from storage, saturating subtraction, public rules on chain, no admin power over outcomes, generated tables only.
- Session keys never receive a grant. Handles are granted to the player's wallet.
- Solidity: NatSpec on every external function, custom errors, checks then effects then interactions, an event for every public state change, events carry public data only.
- Odds, thresholds, outcome words, prices, distances, masks, and codes in Solidity come from `contracts/generated/`, written by `@deeppull/game-data` codegen. Generated files are committed and never edited by hand; a test fails when they drift from the generator.
- Budgets (PRD 12.7): `cast` below 50 percent of the per transaction HCU limits (20,000,000 in total, 5,000,000 of depth); purchases, selling, and towing far below. Gas per function is recorded; the per transaction gas cap is 16,777,216.
- An uninitialized handle (`bytes32(0)`) means zero. Registration writes only the coin balance; cargo, earnings, and the map counter start uninitialized.
- Work happens on the branch `feat/contracts-core-loop`, one commit per task.

## Review Focus

1. **A handle that leaks through the ACL.** A cell roll or a record roll that the player, a session key, or anyone else can decrypt reveals the lakebed. Pinned in Task 5 with `decrypt` attempts that must be refused and `cleartextDb` reads that prove the values exist.
2. **Work that depends on the outcome.** HCU and gas of `cast` must be identical for all seven results in the same public state. Pinned in Task 5 with a harness that sets the cell roll.
3. **A second finalization or a forged cleartext.** `finalizePurchase` must accept the proof once, reject a forged value, and reject a proof for an older request. Pinned in Task 6.
4. **Session key edge cases.** An expired key, a key that was replaced, a key that belongs to another player, and a registered wallet used as a session key. Pinned in Task 4.
5. **Actions at the wrong place or time.** Casting while still traveling, on a cooling cell, with a tool the lake forbids, selling from a lake, buying outside Town, acting before the season starts, after it ends, or while paused. Pinned in Tasks 4 to 6.

---

### Task 1: Package scaffold

**Files:**

- Create: `packages/contracts/package.json`, `hardhat.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `turbo.json`, `.gitignore`
- Modify: `README.md`, `.prettierignore`

**Interfaces:**

- Produces scripts `build` (`hardhat build`), `test` (`hardhat test`), `test:budget`, `typecheck`, `lint`, `clean`. `build` depends on `@deeppull/game-data#codegen` through Turborepo.
- Produces the Hardhat config: plugins `hardhatToolboxViemPlugin` and `fhevmPlugin`; networks `hardhatMainnet` (simulated), `localhost`, `sepolia` (configuration variables `SEPOLIA_RPC_URL`, `SEPOLIA_PRIVATE_KEY`).

- [x] **Step 1:** Create the package, resolve with `pnpm install --lockfile-only`, check the lockfile against the denylist, install with `--frozen-lockfile`.
- [x] **Step 2:** Verify `pnpm --filter @deeppull/contracts build` exits 0 once Task 2 has produced the first contract; `pnpm lint` and `pnpm typecheck` exit 0.
- [x] **Step 3: Commit** `chore(contracts): scaffold the Hardhat 3 package`.

---

### Task 2: Solidity emitters

**Files:**

- Create: `packages/game-data/src/codegen/emit-solidity.ts`
- Modify: `packages/game-data/src/codegen/cli.ts`, `packages/game-data/turbo.json`
- Create (generated): `packages/contracts/contracts/generated/LakeTables.sol`, `packages/contracts/contracts/generated/Catalog.sol`
- Test: `packages/game-data/test/codegen-solidity.test.ts`

**Interfaces:**

- Produces `buildSolidityFiles(): readonly GeneratedFile[]` and the CLI flag `--contracts <dir>`, default `../contracts/contracts/generated` next to the package.
- Produces the deployed library `LakeTables` with `external pure` functions: `entryCount(uint8 lakeId, uint8 zone) returns (uint256)`, `lowerBounds(lakeId, zone) returns (bytes memory)` (2 bytes per entry, big endian), `words(lakeId, zone) returns (bytes memory)` (8 bytes per entry, big endian), `thresholds(lakeId, zone) returns (uint16 tMetal, uint16 tValuable, uint16 tTreasure)`, `lookupPlain(lakeId, zone, uint16 roll) returns (uint64 word)`. Unknown lake or zone reverts with `UnknownLakeZone`.
- Produces the internal library `Catalog`: constants and `internal pure` lookups for magnet and cargo capacities in grams, minimum cast intervals, cell cooldown, grid size, zone of a cell, cable level of a zone, distances in meters, travel seconds per km, tow time factor, tank size, fuel per km, tow fee, tool masks, shared lake flag, starting coins, session limit, strain factors, hazard code bound, container code bounds, and `skuPrice(uint16 sku) returns (uint64 price, bool sold)`.

- [x] **Step 1: Write the failing tests:** the emitted sources are deterministic and LF only; `LakeTables.sol` holds 12 tables whose byte strings decode to the in memory tables; `Catalog.sol` holds every shop price; the committed generated files equal the generator output.
- [x] **Step 2:** Run and confirm they fail.
- [x] **Step 3:** Implement the emitter and extend the CLI.
- [x] **Step 4:** Run game-data tests, codegen, and `hardhat build`; all pass.
- [x] **Step 5: Commit** `feat(game-data): emit Solidity tables and the catalog`.

---

### Task 3: Select tree library

**Files:**

- Create: `packages/contracts/contracts/libraries/FheLookup.sol`, `packages/contracts/contracts/test/FheLookupHarness.sol`
- Test: `packages/contracts/test/libraries/fhe-lookup.test.ts`, `packages/contracts/test/helpers/tables.ts`

**Interfaces:**

- Produces `FheLookup.lookup(euint16 roll, bytes memory lowerBounds, euint64[] storage leaves) internal returns (euint64 word)`: bottom up pairwise merge. Each round joins neighbors with `select(ge(roll, lowerBound of the right part), right, left)`; an odd part carries over. `n - 1` comparisons and `n - 1` selects, depth of one comparison plus `ceil(log2 n)` selects.
- Produces `FheLookup.unpack(euint64 word) internal returns (euint8 code, euint32 grams, euint64 value)` and `FheLookup.saturatingSub(euint64 a, euint64 b) internal returns (euint64)`.
- The harness stores leaves for one lake zone, looks up a plaintext roll that it encrypts trivially, and exposes the handles. It exists for tests only.

- [x] **Step 1: Write the failing tests:** for every lake zone, the encrypted lookup equals `lookupPlain` of `@deeppull/game-data` and of `LakeTables` at the first and last roll of every entry; `unpack` returns the catalog fields; `saturatingSub` returns 0 when `b > a`; the lookup of the largest table stays below 6,000,000 HCU and 500,000 HCU of depth; a sample of random rolls per lake zone matches the generated distribution (300 by default, 10,000 with `DEEPPULL_FULL_STATS=1`).
- [x] **Step 2:** Run and confirm they fail.
- [x] **Step 3:** Implement the library and the harness.
- [x] **Step 4:** Run the tests; all pass.
- [x] **Step 5: Commit** `feat(contracts): add the encrypted select tree`.

---

### Task 4: Game skeleton, registration, sessions, travel

**Files:**

- Create: `contracts/libraries/GameTypes.sol`, `contracts/interfaces/IDeepPullGame.sol`, `contracts/logic/PlayerLogic.sol`, `contracts/core/DeepPullGame.sol`, `contracts/test/DeepPullGameHarness.sol`
- Test: `test/core/registration.test.ts`, `test/core/travel.test.ts`, `test/helpers/game.ts`

**Interfaces:**

- Produces `GameTypes` with the structs of PRD 12.2 and `State` (season bounds, player cap, pause flag, the mappings of PRD 12.2, `leaves[lakeId][zone]`, the seven result code handles).
- Produces `DeepPullGame(uint64 seasonStart, uint64 seasonEnd, uint16 playerCap)`, `initLakeZone(uint8 lakeId, uint8 zone)` (anyone, once per table), `tablesReady()`, `register`, `setSession`, `travel`, `towToTown`, `pause`, `unpause`, and views for the public structs and the encrypted handles.
- Player resolution: the wallet itself, or the wallet whose active, unexpired session key is `msg.sender`. `register` and `setSession` accept the wallet only.
- `travel` follows PRD 8.3 step by step; a trip is counted when a player arrives back in Town from a lake. `towToTown` needs a lake, an arrived player, and a tank that cannot cover the way back; it takes `TOW_TIME_FACTOR` times the minimum travel time and charges the fee with a saturating subtraction.

- [x] **Step 1: Write the failing tests** for registration (profile, 50 coins decryptable by the wallet only, cap, season end, tables not ready, session forwarding of ETH), sessions (replace, revoke, expiry, foreign key, wallet as key), travel (each revert of PRD 8.3, fuel, arrival time, vehicle change only in Town, lake masks), towing, and pause.
- [x] **Step 2:** Run and confirm they fail.
- [x] **Step 3:** Implement.
- [x] **Step 4:** Run the tests; all pass.
- [x] **Step 5: Commit** `feat(contracts): add registration, session keys, and travel`.

---

### Task 5: Cast

**Files:**

- Create: `contracts/logic/CastLogic.sol`
- Modify: `contracts/core/DeepPullGame.sol`, `contracts/test/DeepPullGameHarness.sol`
- Test: `test/core/cast.test.ts`, `test/core/cast-acl.test.ts`, `test/core/cast-constant-work.test.ts`

**Interfaces:**

- Produces `cast(uint16 cellIndex, uint8 toolClass)` and `CastLogic.cast(State storage, address player, uint16 cellIndex, uint8 toolClass)`, following PRD 8.4 steps 1 to 12. Result codes 0 to 6 are selected from handles stored at construction. Without the kit a hazard that fits subtracts its penalty from the coins, saturating at zero; with the kit it adds the same amount to the cargo value.
- The harness adds `setCellRoll(owner, lakeId, cellIndex, roll)`, `setCoins(player, amount)`, and `setCargo(player, vehicleClass, grams, value)`, each with the grants of the ACL matrix.

- [x] **Step 1: Write the failing tests:** each public check reverts with its error; each of the seven results from a set roll, with the decrypted result code, outcome word, cargo, coins, and cell refill; hazard with and without the kit; the shared Quarry cell and its common cooldown; ACL matrix (player decrypts result, outcome, coins, cargo; another account and the session key cannot; nobody decrypts the cell roll or the record roll); identical HCU and gas across the seven results; `cast` below 50 percent of both HCU limits.
- [x] **Step 2:** Run and confirm they fail.
- [x] **Step 3:** Implement.
- [x] **Step 4:** Run the tests; all pass.
- [x] **Step 5: Commit** `feat(contracts): add cast with encrypted outcome resolution`.

---

### Task 6: Selling and purchases

**Files:**

- Create: `contracts/logic/ShopLogic.sol`
- Modify: `contracts/core/DeepPullGame.sol`
- Test: `test/core/sell.test.ts`, `test/core/purchase.test.ts`, `test/core/exploits.test.ts`

**Interfaces:**

- Produces `sellCargo(uint8 vehicleClass)`, `requestPurchase(uint16 sku, uint16 quantity)`, `finalizePurchase(address player, uint256 purchaseId, bytes cleartexts, bytes proof)`.
- `sellCargo` adds the cargo value to coins and lifetime earnings, clears both cargo handles, and raises the cargo epoch. It works while paused and closes when the season ends (see the execution notes).
- `requestPurchase` checks the public prerequisites of the SKU family, computes `ok = coins >= price`, subtracts with a select, stores one pending purchase per player, and marks `ok` publicly decryptable. `finalizePurchase` builds the handle list from storage, verifies the proof, applies the purchase when `ok` is true, and clears the pending purchase. Anyone may call it, once, also while paused and after the season.

- [x] **Step 1: Write the failing tests:** selling (balance, earnings, epoch, cleared cargo, only in Town, any owned vehicle); every SKU family with its prerequisite and effect; an unaffordable purchase leaves the balance and the state unchanged; forged cleartext, second finalization, finalization by a stranger, a new request while one is pending; the exploit regressions of PRD 12.9 that the core loop covers.
- [x] **Step 2:** Run and confirm they fail.
- [x] **Step 3:** Implement.
- [x] **Step 4:** Run the tests; all pass.
- [x] **Step 5: Commit** `feat(contracts): add selling and two step purchases`.

---

### Task 7: Budgets, deployment module, documentation

**Files:**

- Create: `packages/contracts/test/budget/budget.test.ts`, `packages/contracts/HCU.md`, `packages/contracts/GAS.md`, `packages/contracts/ignition/modules/DeepPullGame.ts`
- Modify: `README.md`, `docs/PRD.md`

**Interfaces:**

- Produces `test:budget`, which measures every FHE function in fixed public states and rewrites `HCU.md` and `GAS.md`, including contract sizes against the 24,576 byte limit.
- Produces the Ignition module with the parameters `seasonStart`, `seasonEnd`, `playerCap`, the libraries, and the 12 `initLakeZone` calls.

- [x] **Step 1:** Write the budget test and the module; run `test:budget`; check the files in.
- [x] **Step 2:** Write the measured values into PRD sections 12.7, 12.8, and 21.
- [x] **Step 3:** `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test` exit 0 from the root.
- [x] **Step 4: Commit** `feat(contracts): record HCU and gas budgets and add the deployment module`.

---

## Execution notes

Executed inline on November 11, 2026 on the branch `feat/contracts-core-loop`, one commit per task. The package has 105 tests; `pnpm lint`, `pnpm typecheck`, `pnpm build`, and `pnpm test` exit 0 from the root on Windows. CI has not run yet because the repository has no remote.

Deviations from the plan:

- **Selling after the season.** The plan let `sellCargo` work after the season. It now ignores the pause and reverts with `SeasonEnded` once the season is over. PRD 8.14 says that gameplay functions revert after the season, and a sale after `revealScores` would replace the lifetime earnings handle with one that is not publicly decryptable, which would block `publishScores`. PRD 8.7 states the rule.
- **Test files of Task 6.** Selling and purchases share one player and one balance, so they live in one file, `test/core/shop.test.ts`, instead of `sell.test.ts` and `purchase.test.ts`. The exploit regressions are in `test/core/exploits.test.ts` as planned. The tests of Task 6 were written together with the implementation, so they were not watched failing first.
- **Detector and cosmetic SKUs.** `requestPurchase` reverts with `SkuNotAvailable` for them until the next contracts plan adds their systems.
- **Gas in the constant work test.** The cleartext mock stores every cleartext, so its gas depends on the values. The tests compare HCU, HCU depth, and the number of events across the seven cast results, and only bound the gas. `CLAUDE.md` section 7 rule 3 asks for a gas comparison too: that has to be done on Sepolia.
- **Writing the reports.** `HCU.md` and `GAS.md` are written only by the `test:budget` script. The normal test run measures the same functions, checks the budgets, and fails when `HCU.md` is out of date. `GAS.md` is not compared, because gas on the mock changes from run to run.

Measured on the mock (`packages/contracts/HCU.md`, `packages/contracts/GAS.md`):

| Function                       | Total HCU       | HCU depth      | Gas                  |
| ------------------------------ | --------------- | -------------- | -------------------- |
| `cast`, cell touched before    | 6,633,066 (33%) | 927,032 (19%)  | 7.6 to 8.2 million   |
| `cast`, first cast at a cell   | 6,656,162 (33%) | 950,032 (19%)  | up to 8.8 million    |
| `sellCargo`                    | 324,000 (1.6%)  | 162,000 (3.2%) | 0.37 to 0.43 million |
| `requestPurchase`, `towToTown` | 304,000 (1.5%)  | 188,000 (3.8%) | 0.37 to 0.49 million |
| `initLakeZone`                 | up to 1,536     | 32             | 3.0 to 5.3 million   |

The largest contract is `CastLogic` with 9,442 of 24,576 bytes. A season costs about 62.8 million gas to deploy. A full core loop progression is 532 transactions and about 3.1 billion gas on the mock, 99% of it in casts.

Open after this plan:

- Sepolia measurements of HCU, gas, and gas equality across cast results, and the per block HCU limit. They need `SEPOLIA_RPC_URL` and `SEPOLIA_PRIVATE_KEY` in the Hardhat keystore.
- The statistical test of PRD 12.9 (10,000 mock casts per lake zone).
- The season scripts of `CLAUDE.md` section 4 (`deploy:live`, `deploy:showcase`, `reveal:showcase`, `test:sepolia`), which belong to the season operations plan.
