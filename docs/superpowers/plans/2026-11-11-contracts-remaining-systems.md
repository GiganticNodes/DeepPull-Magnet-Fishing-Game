# Contracts Remaining Systems Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete `DeepPullGame` on the FHEVM mock: containers, the metal detector, treasure maps, daily missions, cosmetics, the museum, and the season reveal with on chain verification, each with ACL, constant work, HCU, and gas tests.

**Architecture:** The game keeps the storage and the external API and delegates to more deployed libraries: `ContainerLogic` (`openContainer`), `LakebedLogic` (`scan`, `useTreasureMap`), `TownLogic` (`claimMission`, `equipCosmetic`), `MuseumLogic` (`exhibit`, `finalizeExhibit`), and `RevealLogic` (`revealScores`, `publishScores`, `revealRecords`, `verifyRecord`). New game numbers come from `@deeppull/game-data` codegen: `Catalog` grows by the detector, mission, museum, and cosmetic numbers, and a new generated library `ContainerTables` holds the container thresholds and the tier words.

**Tech Stack:** unchanged from `2026-11-11-contracts-core-loop.md`.

**Spec:** `docs/PRD.md` sections 8.6, 8.9, 8.10, 8.13, 8.14, 8.17, 8.18, 11, 12.2 to 12.9; `CLAUDE.md` section 7.

## Scope

In: `openContainer`, `scan`, `useTreasureMap`, `claimMission`, `equipCosmetic`, the detector and cosmetic SKUs, `exhibit`, `finalizeExhibit`, `revealScores`, `publishScores`, `revealRecords`, `verifyRecord`, their views and events, the statistical test and the remaining exploit regressions of PRD 12.9, the budget rows of every new function, and the deployment module.

Out: Sepolia measurements and smoke tests (they need the developer's keystore variables), the season scripts and runbooks (season operations plan), and everything outside `packages/contracts` and `packages/game-data`.

## Global Constraints

- All constraints of the core loop plan still hold: `CLAUDE.md` section 7 in full, the ACL matrix and nothing else, constant work for a given public state, generated tables only, NatSpec, custom errors, events with public data only.
- Work happens on the branch `feat/contracts-remaining-systems`, one commit per task. After the last task the branch is fast forwarded into `main` (the developer asked for the whole build without a pause at plan boundaries).
- `HCU.md` and `GAS.md` are regenerated with `test:budget` whenever FHE work changes.

## Design rulings

1. **Container lookup.** The packed thresholds of a container (five cumulative weights, 9 bits each) are chosen with `FheLookup.lookup` keyed by the item code: nine stored leaves, lower bounds `0, 50, 51, ... 57`. The five thresholds are unpacked with scalar shifts and masks and compared with the tier roll. The five flags are monotone, so one balanced tree of five selects picks the tier word `(value << 8) | (101 + 4 * tier)` from six stored leaves; code and value are unpacked from that one word. `FheLookup` gets `selectByFlags` for this, and `lookup` is rebuilt on top of it, so the tree logic still exists once.
2. **Leaves of the container tables** are stored by the constructor. They are 15 trivial encryptions, and `tablesReady` keeps meaning the 12 lake zone tables.
3. **Scan signals** are one `euint8` handle per cell, as in PRD 12.2, built from two scalar comparisons and two selects over the stored constants 0, 1, and 2. If the measured gas of a 5 x 5 scan over untouched cells comes close to the transaction cap, the window is split into two transactions; the feature is not reduced.
4. **Detector charges** are a public token bucket: `min(max, stored + elapsed / recharge)`. The recharge clock restarts when a charge is taken from a full detector. Buying or upgrading the detector fills it.
5. **Treasure maps.** `useTreasureMap` needs a private lake, an arrived player, and a cell the cable reaches. It always draws the new roll and always writes the cell and the counter; selects decide what is kept.
6. **Mission days.** `day = timestamp / 86,400`. The snapshot of the public counters is taken before the first counter change or claim of a day. `claimMission(day, index)` requires `day` to be the current day, because the progress of an earlier day is gone once the snapshot moved on. Rewards do not count as lifetime earnings.
7. **Exhibit state** is extended to `0` none, `1` requested with the outcome, `2` requested with the outcome and the content code, `3` finalized. The request fixes the handle list, so opening the container between request and finalization cannot make the proof impossible. An exhibit counts for the counter and the mission when the proven item code is not zero.
8. **`exhibit`** is blocked by a pause and works after the season. `finalizeExhibit`, the reveal functions, and `verifyRecord` are never blocked.
9. **Scores.** Lifetime earnings change only in `sellCargo`, which closes with the season, so the handles are final when `revealScores` runs. A player who never sold has no handle and gets final earnings 0 without a proof. `publishScores` rebuilds the handle list from storage in registration order.
10. **Record reveal** is sequential per player: `fromRecord` must be the number of records already revealed. `verifyRecord` is a stateless check that emits an event; Caught and Cargo Full are both consistent with an item that fits, because the cargo weight of that moment is not public.
11. **Statistical test.** 10,000 rolls are drawn with `FHE.randEuint16` in batches through the harness, read from the cleartext mock, and mapped through `LakeTables.lookupPlain` for all 12 lake zones. With the lookup test (encrypted and plaintext lookups agree at both ends of every entry) this covers what 10,000 casts per lake zone would, at a cost the test suite can afford.

## Review Focus

1. **A new handle outside the ACL matrix.** Scan signals go to the scanning player only; the map counter and the content code to the wallet only; a cell roll written by `scan` or `useTreasureMap` to nobody. Pinned with decrypt attempts that must be refused.
2. **Work that depends on a secret.** `openContainer` on a container, on another catch, and on a record with no outcome; `useTreasureMap` with and without a map; `scan` over any contents: equal HCU and depth per public state.
3. **Reveal before its time.** `revealScores` and `revealRecords` before the season end; `verifyRecord` and `publishScores` before their reveal; a second `publishScores` or `finalizeExhibit`; a forged cleartext in every proof check.
4. **Museum accounting.** A code counts once per player, the first discovery bonus goes to one player per season, and a tier set bonus is paid once.
5. **Counters that can be farmed.** Mission progress from another day, a second claim, a claim with the snapshot taken after the work, charges above the maximum, a map in Quarry Lake.

---

### Task 1: Generated numbers and container tables

**Files:**

- Modify: `packages/game-data/src/codegen/emit-solidity.ts`, `packages/game-data/test/codegen-solidity.test.ts`
- Generated: `packages/contracts/contracts/generated/Catalog.sol`, `packages/contracts/contracts/generated/ContainerTables.sol`

**Interfaces:**

- `Catalog` gains the detector (`detectorRadius`, `detectorMaxCharges`, `detectorRechargeSeconds`), missions (`MISSION_COUNT`, `MISSIONS_PER_DAY`, `MISSION_DAY_SECONDS`, counter kinds, `missionCounter`, `missionTarget`, `missionReward`), the museum (`museumPoints`, `tierItemMask`, `tierSetBonus`, code ranges, `TREASURE_MAP_CODE`), and cosmetics (`COSMETIC_COUNT`, `COSMETIC_SLOT_COUNT`, `COSMETIC_SLOT_BITS`, `cosmeticSlotMask`, `cosmeticVehicle`).
- `ContainerTables` (internal library): `lowerBounds()`, `thresholdWords()`, `tierWords()` as packed bytes, the bit layout constants, and `thresholdsOf(code)` in plaintext.

- [x] **Step 1:** Write the failing codegen tests.
- [x] **Step 2:** Extend the generator, run codegen, commit the generated files.
- [x] **Step 3: Commit** `feat(game-data): emit detector, mission, museum, cosmetic, and container tables`.

### Task 2: Containers

**Files:**

- Create: `contracts/logic/ContainerLogic.sol`, `test/core/container.test.ts`
- Modify: `contracts/libraries/GameTypes.sol`, `contracts/libraries/FheLookup.sol`, `contracts/core/DeepPullGame.sol`, `contracts/interfaces/IDeepPullGame.sol`, the harness, `test/helpers/game.ts`, `test/libraries/fhe-lookup.test.ts`

**Interfaces:**

- `GameTypes.State` gains every remaining mapping of PRD 12.2, `ScanRecord`, `Museum`, `DaySnapshot`, the container and tier leaves, and `zero16`.
- `openContainer(uint256 recordId)`: the record is in the current cargo epoch of its vehicle and was not opened; emits `ContainerOpened(player, recordId)`.

- [x] **Step 1:** Write the failing tests: every container code with the first and last roll of each tier, a non container, a record without an outcome, the Torn Treasure Map, opening twice, opening after the sale, the ACL of the content code and the map counter, constant work.
- [x] **Step 2:** Implement and run.
- [x] **Step 3: Commit** `feat(contracts): add container opening`.

### Task 3: Metal detector and treasure maps

**Files:**

- Create: `contracts/logic/LakebedLogic.sol`, `test/core/detector.test.ts`, `test/core/treasure-map.test.ts`
- Modify: `contracts/logic/ShopLogic.sol` (detector SKUs), game, interface, harness, helpers

**Interfaces:**

- `scan(uint16 centerCell)`, `scanCount`, `getScan`, `scanChargesOf`; emits `Scanned(player, lakeId, centerCell, radius, scanId)`.
- `useTreasureMap(uint16 cellIndex)`; emits `MapUsed(player, lakeId, cellIndex)`.

- [x] **Step 1:** Write the failing tests: signals for empty, metal, and valuable cells, the clipped window, cells generated by the scan, charges and recharge, the purchase filling the charges, the ACL of signals and rolls, Quarry Lake; the map with and without a counter, the roll range, a map in Quarry Lake, an unreachable cell, constant work.
- [x] **Step 2:** Implement and run.
- [x] **Step 3: Commit** `feat(contracts): add the metal detector and treasure maps`.

### Task 4: Daily missions and cosmetics

**Files:**

- Create: `contracts/logic/TownLogic.sol`, `contracts/libraries/DayCounters.sol`, `test/core/missions.test.ts`, `test/core/cosmetics.test.ts`
- Modify: `PlayerLogic`, `CastLogic`, `ShopLogic` (snapshot before a counter change, cosmetic SKUs), game, interface

**Interfaces:**

- `claimMission(uint32 day, uint8 index)`, `missionStateOf`; emits `MissionClaimed(player, day, index, reward)`.
- `equipCosmetic(uint8 slot, uint8 cosmeticId)`; emits `CosmeticEquipped(player, slot, cosmeticId)`.

- [x] **Step 1:** Write the failing tests: each of the six missions, the three missions of a day, progress from the day before, a second claim, a wrong day or index, the reward by vehicle class; buying, equipping, and removing cosmetics, slot rules, paint for a vehicle that is not owned.
- [x] **Step 2:** Implement and run.
- [x] **Step 3: Commit** `feat(contracts): add daily missions and cosmetics`.

### Task 5: Museum

**Files:**

- Create: `contracts/logic/MuseumLogic.sol`, `test/core/museum.test.ts`
- Modify: game, interface, `ShopLogic` or `DayCounters` as needed

**Interfaces:**

- `exhibit(uint256 recordId)`, `finalizeExhibit(address player, uint256 recordId, bytes cleartexts, bytes proof)`, `museumOf`, `firstFinderOf`; emits `ExhibitRequested` and `Exhibited(player, recordId, code, contentCode, points, firstDiscovery)`.

- [x] **Step 1:** Write the failing tests: an item, a container with and without content, a hazard, a record without an outcome, points by tier, the first discovery, a code twice, a tier set bonus, a forged cleartext, a second finalization, opening between request and finalization, after the sale, after the season, while paused.
- [x] **Step 2:** Implement and run.
- [x] **Step 3: Commit** `feat(contracts): add the museum registry`.

### Task 6: Season reveal and verification

**Files:**

- Create: `contracts/logic/RevealLogic.sol`, `test/core/reveal.test.ts`
- Modify: game, interface

**Interfaces:**

- `revealScores()`, `publishScores(bytes cleartexts, bytes proof)`, `revealRecords(address player, uint256 fromRecord, uint16 count)`, `verifyRecord(address player, uint256 recordId, bytes cleartexts, bytes proof)`, `finalEarningsOf`, `revealState`; emits `ScoresRevealed`, `ScoresPublished`, `RecordsRevealed`, `RecordVerified`.

- [x] **Step 1:** Write the failing tests: every reveal before the season end, scores of players who sold and who never sold, a forged score, a second publication, batches and their limit, a consistent record of every result, an inconsistent proof, the roll public only after the reveal.
- [x] **Step 2:** Implement and run.
- [x] **Step 3: Commit** `feat(contracts): add the season reveal and record verification`.

### Task 7: Statistics, budgets, deployment, documentation

**Files:**

- Create: `test/core/statistics.test.ts`
- Modify: `test/budget/budget.test.ts`, `test/helpers/budget-report.ts`, `test/core/exploits.test.ts`, `ignition/modules/DeepPullGame.ts`, `test/ignition/deploy.test.ts`, `HCU.md`, `GAS.md`, `README.md`, `docs/PRD.md`

- [x] **Step 1:** Statistical test and the remaining exploit regressions (opening twice, opening after the sale, a map in Quarry Lake).
- [x] **Step 2:** Budget rows for every new function; run `test:budget`; update the module and its test.
- [x] **Step 3:** Write the measured values and the rulings into the PRD; `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test` exit 0 from the root.
- [x] **Step 4: Commit** `feat(contracts): measure the remaining systems and extend the deployment module`.

---

## Execution notes

Executed inline on November 11, 2026 on the branch `feat/contracts-remaining-systems`, one commit per task. The contracts package has 179 tests; `pnpm lint`, `pnpm typecheck`, `pnpm build`, and `pnpm test` exit 0 from the root on Windows. CI has not run yet because the repository has no remote.

Deviations from the plan:

- **Order of tests and code.** The typed viem tests cannot run before the ABI exists, so for the Tasks 2 to 6 each test file was written together with its logic library and run once both compiled. Only the codegen tests of Task 1 were watched failing first.
- **Statistical test.** The rolls are mapped through the TypeScript table (`lookupPlain` of `@deeppull/game-data`), not through `LakeTables.lookupPlain` on chain: 120,000 calls would add nothing, because the lookup test already shows that both resolve every entry alike.
- **Treasure map depth.** Ruling 5 is implemented as written; its budget rule is 10% of the total limit and 20% of the depth limit, because the 16 bit remainder alone costs 580,000 HCU of depth.
- **Mission views.** `daySnapshotOf` and `missionClaimedOf` replace the planned `missionStateOf`: the client computes the progress from the snapshot and the public profile.
- **Deployment module.** It was extended with each library as it was added, not in Task 7.
- **`SkuNotAvailable`** is gone: every SKU family can be bought.

Measured on the mock (`packages/contracts/HCU.md`, `packages/contracts/GAS.md`):

| Function                          | Total HCU         | HCU depth       | Gas                 |
| --------------------------------- | ----------------- | --------------- | ------------------- |
| `openContainer`                   | 2,631,352 (13.2%) | 996,128 (19.9%) | 4.0 to 4.3 million  |
| `scan`, 3 x 3                     | up to 2,187,000   | 188,000         | 3.3 to 4.4 million  |
| `scan`, 5 x 5                     | up to 6,075,000   | 188,000         | 8.6 to 11.7 million |
| `useTreasureMap`                  | 945,000 (4.7%)    | 751,000 (15.0%) | 0.6 million         |
| `claimMission`                    | 133,000 (0.7%)    | 133,000 (2.7%)  | 0.25 million        |
| `revealRecords`, 40 records       | none              | none            | 4.2 million         |
| `exhibit`, finalize, other reveal | none              | none            | below 0.4 million   |

`DeepPullGame` holds 13,227 of 24,576 bytes. A season costs about 72.6 million gas to deploy. A full progression is 579 transactions and about 3.3 billion gas on the mock.

Open after this plan:

- A 5 x 5 scan over untouched cells uses 70% of the transaction gas cap on the mock. Whether it stays one transaction is decided by the Sepolia measurement; the split of ruling 3 is the fallback.
- Sepolia measurements of HCU, gas, and gas equality, and the per block HCU limit. They need `SEPOLIA_RPC_URL` and `SEPOLIA_PRIVATE_KEY` in the Hardhat keystore.
- The season scripts and runbooks of `CLAUDE.md` section 4 and section 16.
