# Client Town Systems and Knowledge Layer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every system the contracts already implement gets its screen: the player's private knowledge of the lakebed, inventory and containers, the metal detector, treasure maps, the notice board with daily missions and the public feed, cosmetics, the museum with its boards, the journal and badges, the season reveal with the verification page, and the session settings.

**Architecture:** One loader reads the wallet's cast records and scans through public views and decrypts their handles for the wallet into a memory store, the record book. Pure functions in `apps/web/src/knowledge/` turn the record book and public events into what the screens show (stuck cells, signals, treasure cells, inventory, journal, badges, verification). Two step public reveals (museum, scores) reuse the pattern of the purchase flow. Public events are read in block chunks so a 30 day season fits the log limits of public RPC endpoints.

**Tech Stack:** As in the client core loop plan. No new dependency.

**Spec:** `docs/PRD.md` sections 8.6, 8.7, 8.9 to 8.18, 13.5, 13.6, and 14; `CLAUDE.md` sections 7 and 9; the external functions in `packages/contracts/contracts/interfaces/IDeepPullGame.sol`.

## Global Constraints

- `CLAUDE.md` section 9 in full: gameplay transactions from the session key; wallet popups only for `register`, `setSession`, the decryption permit, and gas top ups; decrypted values in memory only; no backend, no indexer.
- Another player's confidential value is never shown. Presence uses public events and public views only (PRD 13.6).
- Game numbers come from `@deeppull/game-data`. Points, rewards, windows, charges, and tables are never repeated in the client.
- UI copy: English, short, friendly; tier names and colors Junk (gray), Common (white), Uncommon (green), Rare (blue), Epic (purple), Legendary (gold); never color alone. No em dash.
- A two step action (exhibit, scores) is one action with one progress indicator and resumes after a reload.
- Work happens on the branch `feat/client-town-knowledge`, one commit per task (one per workspace when a task touches several), fast forwarded into `main` after the last task.

## Design rulings

1. **The record book.** `recordCount`/`getRecord` and `scanCount`/`getScan` are read for the wallet at load and after every own transaction that appends or changes a record. The handles (`result`, `outcome`, `contentCode`, signals, map counter) are decrypted in one batch per load and per change; the SDK chunks large batches. The store is scoped like the player store and dropped on a change of wallet, chain, or season.
2. **Events in chunks.** `chain/event-log.ts` reads a contract event from a start block to the latest block in chunks of `LOG_CHUNK_BLOCKS` (Sepolia 10,000, local node unlimited) and caches finished chunks per query in memory.
3. **Stuck knowledge.** For each lake and cell, the latest own cast record decides. A stuck result keeps the bound of `strainBound(result, record.capacityGrams)`. The cell counts as liftable when a usable tool lifts the upper bound. In Quarry Lake the knowledge turns stale when another player cast at the cell afterwards.
4. **Signals.** The latest scan that covers a cell gives its signal. A signal is stale once a `Cast` event at that lake and cell has a block time after the scan (own casts on a private lake, every cast in Quarry Lake).
5. **Treasure cells.** Replayed from events in block order: a `ContainerOpened` of a record whose decrypted content code is 116 adds one map, a `MapUsed` of the wallet spends one when the replayed count is above zero and then marks its cell as treasure. A later own cast at that cell ends the mark. The replayed count is checked against the decrypted map counter; a mismatch hides the treasure marks rather than guessing.
6. **Exhibit flow.** `exhibit(recordId)` then `useDecryptPublicValues` on `[outcome]` or `[outcome, contentCode]` (state 1 or 2 of the record) then `finalizeExhibit`. A record in state 1 or 2 at load is resumed. A container record that is not opened yet asks to be opened first (PRD 8.13).
7. **Season end.** Gameplay screens close when `seasonPhase` is `ended`; the season screen offers `revealScores`, `publishScores`, `revealRecords` in batches of `RECORD_REVEAL_BATCH_MAX`, and the verification page. The browser check mirrors `_castConsistent` and `_contentPossible` of `RevealLogic.sol` and is tested against the same cases.
8. **Client side badges.** Night Owl, Rainmaker, and Naturalist, and the wildlife journal, need the world of the next plan; they are listed as locked with the words "Comes with the open world".

## Review Focus

1. **A confidential value of another player.** Feed, boards, Quarry ripples, and plaques show public facts only. Test: the feed formats a `PurchaseFinalized` without a price and an `Exhibited` with its public code only.
2. **Knowledge that outlives its truth.** A signal or a stuck marker after someone else cast at the cell must read as stale, never as current. Test in Task 2.
3. **A reveal that cannot finish.** A reload between `exhibit` and `finalizeExhibit`, or between `revealScores` and `publishScores`, must resume, and a finalization someone else sent first counts as done. Tests in Tasks 7 and 9.
4. **A season with many events.** The feed and the staleness checks must work when the season holds more blocks than one log query allows. Test of the chunking in Task 1.
5. **Selling a closed container.** The merchant warns about unopened containers in the cargo before selling, and during the last day of the season about unsold cargo (PRD 8.7). Test in Task 3.

---

### Task 1: Event log and the record book

**Files:**

- Create: `apps/web/src/chain/event-log.ts`, `apps/web/src/chain/use-record-book.ts`, `apps/web/src/state/record-book.ts`, tests next to them
- Modify: `apps/web/src/app/config.ts` (`LOG_CHUNK_BLOCKS`), `apps/web/src/screens/Game.tsx` (mount the loader below the permit gate)

**Interfaces:**

- Produces: `blockChunks(from: bigint, to: bigint, size: bigint | undefined): readonly { fromBlock: bigint; toBlock: bigint }[]`; `useContractEvents(eventName, args?, fromBlock?)` returning the parsed logs with block numbers and timestamps; `OwnRecord` `{ id: bigint; lakeId; cell; toolClass; vehicleClass; capacityGrams; cargoEpoch; timestamp; opened; exhibitState; result; outcome: bigint; contentCode: number }`; `OwnScan` `{ id: bigint; lakeId; centerCell; radius; timestamp; signals: readonly number[] }`; `useRecordBook()` → `{ records, scans, mapCount, ready, refresh() }`.

- [x] **Step 1:** Tests for `blockChunks`: one chunk without a size; `0..25_000` with 10,000 gives `0..9_999`, `10_000..19_999`, `20_000..25_000`; an empty range gives none.
- [x] **Step 2:** Tests for the record book store: records and scans replace by id, the store empties on a new scope.
- [x] **Step 3:** Implement. The loader reads counts and records with the game client, decrypts with `useGameDecryption().decryptOwn`, and refreshes after `PLAYER_QUERY_KEYS` change; the fishing flow appends the decrypted cast without a second decryption.
- [x] **Step 4:** `pnpm --filter @deeppull/web test`, `typecheck`, `lint` exit 0.
- [x] **Step 5: Commit** `feat(web): read the record book and public events in chunks`.

### Task 2: The knowledge layer on the grid

**Files:**

- Create: `apps/web/src/knowledge/stuck.ts`, `signals.ts`, `treasure.ts`, `cell-knowledge.ts`, tests
- Modify: `apps/web/src/screens/fishing/CellGrid.tsx`, `FishingScreen.tsx`, `app.css`

**Interfaces:**

- Consumes: `OwnRecord`, `OwnScan`, `useContractEvents`, `usableTools`, `toolCapacityGrams`.
- Produces: `CellKnowledge` `{ stuck?: { strain; bound; liftable: boolean; stale: boolean }; signal?: { value: 0 | 1 | 2; at: number; stale: boolean }; treasure?: true }`; `knowledgeOf(lakeId, inputs) : ReadonlyMap<number, CellKnowledge>`; `scanWindow(centerCell, radius): number[]` (row by row, clipped at the grid edge).

- [x] **Step 1:** Tests: a stuck Almost at capacity 2,000 g is liftable with a 5 kg magnet and not with 3.5 kg; a later own Caught at the cell clears it; in Quarry Lake a later foreign `Cast` turns it stale. `scanWindow(0, 1)` is `[0, 1, 12, 13]`; `scanWindow(cellIndex(5,5), 2)` has 25 cells in row order. A signal is stale after a later `Cast` at its cell. Treasure replay: open map, use map marks the cell; use without a map marks nothing; a mismatch with the decrypted counter hides the marks.
- [x] **Step 2:** Implement the pure functions, then the grid overlay: a strain mark with the bound in the label, a signal dot (Metal, Valuable, faded when stale), a treasure mark, and "liftable now" for stuck cells a usable tool lifts. In Quarry Lake the scene shows a ripple and a small boat marker for 60 seconds where another player cast (public `Cast` events, PRD 13.6).
- [x] **Step 3:** Browser check on the local node: a stuck cell keeps its marker after a reload.
- [x] **Step 4: Commit** `feat(web): show the private knowledge of the lakebed`.

### Task 3: Inventory and containers

**Files:**

- Create: `apps/web/src/knowledge/inventory.ts`, `apps/web/src/screens/inventory/InventoryScreen.tsx`, `ContainerOpening.tsx`, `apps/web/src/chain/open-container.ts`, tests
- Modify: `MerchantScreen.tsx`, `GameBoard.tsx` (Inventory panel everywhere), `player-store.ts` (panel `inventory`)

**Interfaces:**

- Produces: `inventoryOf(records, profile)` → per owned vehicle `{ vehicleClass, items: OwnRecord[] (caught in the current cargo epoch), unopened: OwnRecord[] }`; `openAndReveal(machine, steps)` like `castAndReveal`, returning the content code.

- [x] **Step 1:** Tests: only Caught records of the current epoch are in the cargo; a container is unopened until `opened`; a sold epoch drops out. The merchant warning appears with an unopened container and, in the last 24 hours of the season, with any cargo (PRD 8.7).
- [x] **Step 2:** Implement the inventory panel (records per vehicle, cargo value, open buttons), the opening card (shake, light in the tier color, the content with name, tier, and value, or the Torn Treasure Map), and the merchant warnings.
- [x] **Step 3:** Browser check: open a container caught on the local node.
- [x] **Step 4: Commit** `feat(web): add the inventory and container opening`.

### Task 4: Detector and treasure maps

**Files:**

- Create: `apps/web/src/chain/scan.ts`, `apps/web/src/screens/fishing/ToolsPanel.tsx`, tests
- Modify: `FishingScreen.tsx`, `Hud.tsx` (detector charges, map count)

**Interfaces:**

- Consumes: `scanWindow`, `DETECTOR_LEVELS`, `scanChargesOf`, `mapCountOf`.
- Produces: `scanAndReveal(machine, steps)` returning the decrypted signals of the new scan; the HUD shows charges as `2 of 3` with the next charge time.

- [x] **Step 1:** Tests: the scan preview covers `scanWindow(center, radius)` of the owned level; no button without a detector or charge; the map button only at a private lake, on a reachable cell, with a decrypted count above zero.
- [x] **Step 2:** Implement the scan mode of the grid (preview of the window), the scan transaction, the map use with a confirmation that names the lake and the cell, and the HUD items.
- [x] **Step 3:** Browser check: buy a Pinpointer on the local node and scan.
- [x] **Step 4: Commit** `feat(web): add the metal detector and treasure maps`.

### Task 5: Notice board

**Files:**

- Create: `apps/web/src/knowledge/missions.ts`, `apps/web/src/knowledge/feed.ts`, `apps/web/src/screens/board/NoticeBoard.tsx`, tests
- Modify: `GameBoard.tsx` (Town panel `board`)

**Interfaces:**

- Produces: `missionProgress(profile, snapshot, today): Record<MissionCounter, number>` (zero when `snapshot.day !== today`; `lakesCast` counts lakes whose casts rose); `feedEntries(events): FeedEntry[]` newest first, each `{ at, text }`.

- [x] **Step 1:** Tests: progress against the counters of `TownLogic._progress`, reward by the highest owned vehicle (`MISSION_REWARD_BY_CLASS`), claimed bits from `missionClaimedOf`; the feed words for `PlayerRegistered`, `PurchaseFinalized` (successful only, item label without price), `Exhibited` with first discovery, `MissionClaimed`.
- [x] **Step 2:** Implement the board with the three missions of the day, progress meters, claim buttons, the time until the next UTC day, and the feed.
- [x] **Step 3: Commit** `feat(web): add the notice board with missions and the public feed`.

### Task 6: Cosmetics

**Files:**

- Create: `apps/web/src/knowledge/cosmetics.ts`, `apps/web/src/screens/stall/MarketStall.tsx`, `apps/web/src/screens/wardrobe/Wardrobe.tsx`, tests
- Modify: `WorkshopScreen.tsx` (paint, stickers, magnet skins), `GameBoard.tsx`

**Interfaces:**

- Produces: `equippedOf(word: bigint): number[]` (slot `s` is `(word >> 5s) & 31`); `slotOptions(slot, owned)`.

- [x] **Step 1:** Tests: decoding the equipped word for slots 0 and 11; a paint is offered for the slot of its own vehicle only.
- [x] **Step 2:** Implement the street stall (hats, vests, boots), the mechanic shelves, and the wardrobe with `equipCosmetic`.
- [x] **Step 3: Commit** `feat(web): add cosmetics, the market stall, and the wardrobe`.

### Task 7: Museum

**Files:**

- Create: `apps/web/src/chain/exhibit.ts`, `apps/web/src/chain/ExhibitProvider.tsx`, `apps/web/src/knowledge/museum.ts`, `apps/web/src/screens/museum/MuseumScreen.tsx`, `Boards.tsx`, tests
- Modify: `packages/fhe-client/src/decryption.ts` (`provePublicValues(handles)` beside `provePublicFlag`), `InventoryScreen.tsx` (register buttons)

**Interfaces:**

- Produces: `exhibitRecord(machine, steps)` and `resumeExhibit(machine, steps)` like `buy`/`resumePurchase`; `collectionOf(museum)` → the 85 entries with `registered`; `curatorBoard(players)` sorted by points, then earlier `pointsReachedAt`; `progressBoard(profiles)`.

- [x] **Step 1:** Tests: the flow and its resume as in `purchase.test.ts`, including `ExhibitNotRequested` from a finalization someone else sent first; masks decode (item code `c` is bit `c`, content code `c` is bit `c - 101`); board order and ties; a closed container asks to be opened first.
- [x] **Step 2:** Implement the museum: own collection with points, plaques from `Exhibited` events with `firstDiscovery`, other players' collections, the Curator and Progress boards.
- [x] **Step 3:** Browser check: register a caught item on the local node.
- [x] **Step 4: Commit** per workspace: `feat(fhe-client): decrypt several public values with one proof`, `feat(web): add the museum and the boards`.

### Task 8: Journal and badges

**Files:**

- Create: `apps/web/src/knowledge/journal.ts`, `badges.ts`, `apps/web/src/screens/journal/JournalScreen.tsx`, tests

**Interfaces:**

- Produces: `journalOf(records, museum)` → 85 entries `{ entry, found, registered }`; `badgesOf(records, scans, profile)` → each badge of PRD 8.16 `{ id, title, earned, locked }`.

- [x] **Step 1:** Tests for every badge that the record book decides (First Pull, Junk Collector at 50, Safe Cracker at 10 opened safes, Heavy Lifter at 900 kg, Crane Operator, Lake Explorer, Bomb Squad at 5, Legend Hunter, Second Try, Signal Reader at 10, Archivist) and the three locked ones.
- [x] **Step 2:** Implement the journal with silhouettes for unfound entries and the badge list.
- [x] **Step 3: Commit** `feat(web): add the journal and badges`.

### Task 9: Season end, Tycoon board, and verification

**Files:**

- Create: `apps/web/src/knowledge/verify.ts`, `apps/web/src/chain/reveal.ts`, `apps/web/src/screens/season/SeasonScreen.tsx`, `VerificationPage.tsx`, tests

**Interfaces:**

- Produces: `checkRecord(record: { lakeId; cell; capacityGrams; opened }, clear: { roll; result; outcome; content? }): { entry: LakeZoneEntry; expected: string; consistent: boolean }`; `publishSteps` reading the earnings handles of the players who sold, in registration order.

- [x] **Step 1:** Tests mirroring `_castConsistent` and `_contentPossible`: Empty, each strain level at its bound, a hazard, Caught and Cargo Full for a fitting item, a content of a tier the container cannot hold.
- [x] **Step 2:** Implement the season screen (phase, reveal buttons with one progress each, Tycoon board with ties by museum points, then earlier registration) and the verification page (roll, table entry, result side by side; on chain check with `verifyRecord`).
- [x] **Step 3:** Browser check on the local node after moving its clock past the season end with `evm_increaseTime` and `evm_mine`.
- [x] **Step 4: Commit** `feat(web): add the season reveal and the verification page`.

### Task 10: Settings, HUD extras, documentation

**Files:**

- Create: `apps/web/src/screens/settings/SettingsScreen.tsx`, `apps/web/src/state/activity-store.ts`, `apps/web/src/screens/hud/TransactionChip.tsx`, tests
- Modify: `use-transaction.ts` (report to the activity store), `Hud.tsx`, `README.md`, `docs/PRD.md` where behavior was settled, this plan

- [x] **Step 1:** Tests: the activity store shows the newest running action and forgets finished ones after a moment.
- [x] **Step 2:** Implement the settings (session expiry, gas, top up, "Return unused gas" from the session key to the wallet, revoke with `setSession(0, 0)` from the wallet, forget the key in this browser) and the transaction chip.
- [x] **Step 3:** Landing and onboarding of PRD 14: the "How the secret lakebed works" panel, the season selector (live, showcase) when both are deployed, and the funds check before registration (wallet balance against the gas money plus the registration gas, with links to two Sepolia faucets when it is too low).
- [x] **Step 4:** `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test` exit 0 from the root; execution notes; ledger.
- [x] **Step 5: Commit** `feat(web): add the settings, onboarding, and the transaction chip`, then fast forward `main`.

---

## Execution notes

Tasks 1 to 4 were executed inline on November 11, 2026 on the branch `feat/client-town-knowledge`. For Tasks 5 to 10 the developer asked to work in parallel: six agents (All Opus, the developer's choice) each built one feature in its own git worktree from the shared groundwork commits `265b9c7` (`provePublicValues` in `@deeppull/fhe-client`) and `71fb37f` (panel slots in `GameBoard.tsx`, `useRoster`, the query keys). The lead merged the six branches, resolved the appended stylesheet blocks and import lines, and joined the features. The documentation step of Task 10 was done by the lead.

Deviations from the plan:

- **Test controls for the local node (Task 4).** Detectors, permits, and cosmetics cost hundreds of coins that a new player does not have, so `pnpm dev:local --controls` deploys the season as the test harness and `local:grant` gives a registered wallet coins or treasure maps. Granted maps have no `ContainerOpened` event behind them; the treasure replay of ruling 5 then hides the marks, as designed.
- **The fishing flow adds no record by hand.** The record book reads every new record; the decryption of the cast that was just shown hits the decrypt cache of the SDK, so it costs no second request.
- **One place for the registration status.** `ExhibitStatus` sits next to `PurchaseStatus` on every panel, so a registration resumed at load shows wherever the player is.
- **Shared rules moved into packages.** The rule of which cosmetic fits which slot is exported from `@deeppull/game-data` and used by the Solidity codegen and the client; the journal decodes the museum masks through `knowledge/museum.ts`.
- **A replaced session key returns its gas money** after a renewal (a gap the settings agent found in the earlier code).
- **Badge definitions** that the PRD left open were settled and written into PRD 8.16, and the order of the Progress board into PRD 8.15.
- **Settings** cover the session key only. Volume, graphics, controls, and language come with the open world and audio plans.

Verified in the browser on a local season with test controls: the stuck marker of a cast survives a reload; a Tin Coin Box opened to a Rubber Duck; a Pinpointer scan of a 3 x 3 window and a treasure map on D1; a cast at D1 then caught a Knight Gauntlet (Epic, as the map promised); the journal (1 of 85, First Pull earned, the open world badges locked); the notice board (three missions with progress, a mission claimed for 100 coins, the feed); the Bucket Hat bought at the stall and worn through the wardrobe; the Knight Gauntlet registered at the museum (100 points, a first discovery plaque); the settings; the transaction chip through the phases of a cast; and after moving the node's clock past the season end: the renewal of an expired session, the score reveal and publication, the Tycoon board, the reveal of the cast, and the verification page, whose browser check and on chain check both read consistent.

### Whole-branch review

One reviewer (Opus) read the merged branch. It found no high severity issue; every medium and low finding was fixed:

- **Session keys.** Session accounts carry a viem nonce manager, so moves sent close together do not reuse a nonce. A key that a renewal replaced is kept under a separate `:retired` scope until its gas money is back in the wallet, and the sweep is tried again at every visit.
- **The record book.** A load belongs to the player it started for: results that arrive after a wallet, chain, or season switch are dropped, also in `useRecordRefresh`. A failed load is tried again after 15 seconds instead of stopping for good, and the screens keep what they show with a notice while newer records are missing. A node behind the record count returns empty records: only the readable prefix is kept, so the book has no holes and a zero handle is never decrypted.
- **Reads after a mined move.** `readUntil` reads again for a few seconds until the state shows the move: the cast record, the scan, the opened container, and the exhibit request. A finalization that reverted at mining counts as done when the record shows it registered (somebody else finalized first).
- **Fail safe knowledge.** Stuck objects and signals count as possibly changed when a cast or an own treasure map use came in the same second or later, when the casts of the shared lake or the own map uses could not be read, when the record book failed, and on cells of casts of this visit that the book does not hold yet. The fishing panel says so.
- **The event log at season scale.** Chunks and block times are kept for the whole visit and retried. Block times are read six at a time, once per block, and for the shared lake only the times that matter: the newest cast of each cell and the newest casts of other anglers.
- **Selling and the season end.** The merchant waits for the first read of the catches before a sale and warns after a failed read. After the season end the season results, the museum (registrations still work), the inventory, the journal, and the settings stay reachable; containers can no longer be opened.

Open after this plan:

- The plaques refresh with the event poll, up to about 15 seconds after a registration.
- Everything on Sepolia, the open world, the assets, and audio.
