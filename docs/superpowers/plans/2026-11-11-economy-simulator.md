# Economy Simulator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship `tools/economy-sim`, a TypeScript simulator that reads `@deeppull/game-data`, recomputes the per cast table of PRD 9.3, and reproduces the baseline progression of the Python reference within 5 percent.

**Architecture:** Plain ESM TypeScript that Node 24 runs from source. Five small modules: a seeded random source, exact analytics over the generated lake zone tables, a port of the reference player policy, percentile and report helpers, and a CLI. Cell contents are drawn from the same 65,536 slot tables the contract uses, and container contents are drawn through the same tier thresholds.

**Tech Stack:** Node.js 24, TypeScript 5.9.3, Vitest 5.1.0, `@deeppull/game-data`.

**Spec:** `docs/PRD.md` sections 8.9 and 9, `CLAUDE.md` section 8, and `tools/economy-sim/reference/economy_sim_reference.py`, whose policy is the definition of the baseline.

## Scope

This plan covers the baseline policy and the detector option, which is everything the reference models. PRD validation item 8 also asks for treasure maps, missions, the Bomb Disposal Kit, and Quarry contention. Those need policy decisions the reference does not make, so they follow in their own plan once this one reproduces the reference.

## Global Constraints

- Every game number comes from `@deeppull/game-data`. The simulator owns only behavior assumptions (PRD 9.2): 20 s per container opening, 30 s in Town per trip, 20 s per purchase, driving at 72 s per km, cast cycles of 20, 25, 30, 40 s.
- Results are deterministic for a seed on every operating system: no `Math.random`, no clock.
- The TypeScript simulator stays within 5 percent of the reference for the baseline.
- `pnpm --filter @deeppull/economy-sim start` prints the progression percentiles.
- English only, no em dash, LF line endings, kebab case file names, strict TypeScript without `any`.

## Reference numbers

Captured on November 11, 2026 by running the reference. Times are seconds.

| Run                                                 | Step medians 1 to 16                                                                                                              |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 500 players, seed 20261111 (the run behind PRD 9.2) | 305.2, 810.4, 1295.6, 2398.6, 2968.8, 3752.3, 4565.9, 5355.7, 6184.6, 7425.3, 8583.4, 10106.0, 11167.4, 13136.0, 15480.0, 17875.9 |
| 4,000 players, seed 7                               | 325.2, 830.4, 1335.6, 2388.6, 2961.5, 3772.4, 4580.5, 5411.1, 6225.3, 7379.8, 8689.2, 10127.9, 11207.0, 13103.1, 15417.6, 17950.7 |

The 4,000 player run has median casts 375, container opens 47, round trips 25, fuel 2,604, and outcome shares empty 0.1795, stuck 0.0957, hazard 0.0408, caught 0.6736, cargo full 0.0103. With detector levels 1, 2, 3 (500 players, seed 20261111) the final median is 16,910.1, 15,154.4, and 13,587.5 s: 5.4, 15.2, and 24.0 percent faster than the baseline.

## Review Focus

1. **Sampling noise against the 5 percent rule.** The two reference runs above differ by 6.6 percent at step 1, because early medians sit on a few discrete cast counts. Step medians are therefore compared with the 4,000 player run, and the final median also with the PRD run. Pinned in Task 2.
2. **Determinism.** The same seed gives the same result on Windows and Linux. Pinned in Task 2.
3. **A lake with nothing to cast.** When every reachable cell is cooling down the player waits at most 240 s and otherwise leaves; a zone whose expected value is not positive must not spin the loop forever. Pinned in Task 2.
4. **Players who do not finish.** A run that hits the 40 hour limit is counted as not finished and stays out of the medians; the report shows how many finished. Pinned in Task 3.
5. **Bad command line input.** A player count that is not a positive whole number, a detector level outside 0 to 3, or an unknown flag prints a usage message and exits with code 1. Pinned in Task 3.

---

### Task 1: Package, random source, and analytics

**Files:**

- Create: `tools/economy-sim/package.json`, `tsconfig.json`, `eslint.config.mjs`, `vitest.config.ts`
- Create: `tools/economy-sim/src/random.ts`, `tools/economy-sim/src/analytics.ts`
- Test: `tools/economy-sim/test/random.test.ts`, `tools/economy-sim/test/analytics.test.ts`

**Interfaces:**

- Consumes from `@deeppull/game-data`: `getLakeZoneTable`, `lakebedEntryByCode`, `entryWordValue`, `itemSellPrice`, `containerExpectedCoins`, `ZONES`, `cellZone`, `CELL_COUNT`, `CELL_COOLDOWN_SECONDS`, `CAST_CYCLE_TARGET_SECONDS`, `ROLL_SLOTS`.
- Produces `Random = { next(): number; int(bound: number): number; pick<T>(values: readonly T[]): T }` and `createRandom(seed: number): Random` (mulberry32).
- Produces `CastOutcome = { empty, stuck, hazard, caught, coins, cargoGrams, valuableChance, valuableCoins }` and `castOutcome(lakeId, zone, capacityGrams): CastOutcome`, memoized. `coins` counts an item at its sale price, a container at its expected content value, and a hazard at minus its penalty. `cargoGrams` leaves hazards out. Valuable means a roll at or above `tValuable`.
- Produces `ZONE_CELLS` (cell indexes per zone, ascending), `reachableZones(cableLevel)`, `zonesByValue(lakeId, cableLevel, capacityGrams)` (descending coins, stable), `fishingIncomePerMinute(lakeId, toolClass, capacityGrams, cableLevel)`.

`fishingIncomePerMinute` spends `60 / cycle` casts per minute on the zones in value order; a zone supplies `cells / 15` casts per minute because of the cooldown.

- [x] **Step 1: Write the failing tests.** Seven stage rows of PRD 9.3, each chance within 0.6 percentage points and coins within 0.05:

```ts
// [label, lakeId, zone, toolClass, level, empty %, stuck %, hazard %, caught %, coins per cast]
['Start, rope level 1, Village Pond Shore', 1, 0, 1, 1, 21, 27, 2, 50, 9.6],
['Rope level 3, Village Pond Mid', 1, 1, 1, 3, 18, 18, 4, 60, 24.8],
['Pickup level 3, Forest Lake Deep', 2, 2, 2, 3, 16, 0, 6, 78, 78.4],
['Pickup level 3, City River Deep', 3, 2, 2, 3, 17, 35, 4, 44, 55.6],
['Heavy truck level 3, City River Deep', 3, 2, 3, 3, 17, 13, 4, 66, 144.0],
['Crane level 1, Quarry Lake Deep', 4, 2, 4, 1, 18, 1, 4, 77, 268.4],
['Crane level 3, Quarry Lake Deep', 4, 2, 4, 3, 18, 0, 4, 78, 402.4],
```

Also: the four chances sum to 1; `fishingIncomePerMinute(1, 1, 2000, 1)` prints as 28.9 and `(4, 4, 1500000, 3)` as 552.0; `createRandom` repeats for a seed, stays in `[0, 1)`, and rejects an empty list and a bad bound with `RangeError`.

- [x] **Step 2: Run** `pnpm --filter @deeppull/economy-sim test` and confirm the tests fail on missing modules.
- [x] **Step 3: Implement** the two modules.
- [x] **Step 4: Run** tests, `typecheck`, and `lint`; all pass.
- [ ] **Step 5: Commit** `feat(economy-sim): add per cast analytics`.

---

### Task 2: Baseline simulation and detector option

**Files:**

- Create: `tools/economy-sim/src/simulator.ts`
- Test: `tools/economy-sim/test/simulator.test.ts`

**Interfaces:**

- Consumes: Task 1, plus `MAIN_PROGRESSION`, the SKU helpers, `lookupPlain`, `containerTableByCode`, `containerTierForRoll`, `contentCode`, `contentValue`, `magnetCapacityGrams`, `cargoCapacityGrams`, `fuelUnits`, `lakeById`, `DETECTOR_LEVELS`, `DRIVE_SECONDS_PER_KM`, `STARTING_COINS`, `STRAIN_ALMOST_FACTOR`, `STRAIN_HEAVY_FACTOR`.
- Produces `DetectorOption = 0 | 1 | 2 | 3`, `CastResult = 'empty' | 'stuck' | 'hazard' | 'caught' | 'cargoFull'`, `PlayerRun = { finished, reachedSeconds, casts, opens, trips, sales, scans, fuelSpent, coins, results }`, `simulatePlayer(random, detectorLevel?)`, `runSimulation({ players, seed, detectorLevel? }): readonly PlayerRun[]`, `ASSUMPTIONS`.

The policy is a line by line port of `Player` in the reference: `lake_rate`, `tool`, `buy`, `pick_cell`, `try_scan`, `next_ready`, and `session`. Differences, all deliberate: weights are grams; cell contents come from `lookupPlain` with a 16 bit roll; a container draws an 8 bit tier roll and a 2 bit variant; the lake with the best rate is the first best in lake id order; and the wait branch leaves the lake when waiting would not move the clock.

- [x] **Step 1: Write the failing tests**

```ts
const baseline = runSimulation({ players: 2000, seed: 20261111 });
it('lets every player finish the 16 steps');
it('buys the steps at increasing times');
it('never leaves a player with negative coins');
it('repeats exactly for the same seed and differs for another seed');
it('reaches every step within 5 percent of the 4,000 player reference medians');
it('finishes within 5 percent of the PRD median of 17,875.9 s');
it('matches median casts 375, opens 47, trips 25, fuel 2,604 within 5 percent');
it('matches the outcome shares within one percentage point');
it('speeds up by about 5.4, 15.2, 24.0 percent with detector levels 1, 2, 3'); // within 4 points, increasing
it('scans only with a detector');
```

- [x] **Step 2: Run** the tests and confirm they fail.
- [x] **Step 3: Implement** the simulator.
- [x] **Step 4: Run** tests, `typecheck`, and `lint`; all pass.
- [ ] **Step 5: Commit** `feat(economy-sim): simulate the baseline progression`.

---

### Task 3: Report, CLI, and documentation

**Files:**

- Create: `tools/economy-sim/src/report.ts`, `tools/economy-sim/src/cli.ts`
- Modify: `README.md`
- Test: `tools/economy-sim/test/report.test.ts`, `tools/economy-sim/test/cli.test.ts`

**Interfaces:**

- Produces `median(values)`, `tenthPercentile(values)`, `ninetiethPercentile(values)` (the reference definitions: `sorted[floor(n / 10)]` and `sorted[floor(n * 9 / 10)]`), `formatDuration(seconds)`, `summarize(runs): SimulationSummary`, `formatReport(summary): string`.
- Produces the CLI `node src/cli.ts [players] [--seed <n>] [--detector <0 to 3>] [--stages]`. Defaults: 500 players, seed 20261111, no detector. `--stages` prints the per cast table of PRD 9.3 instead of a simulation.
- Transactions are counted like the reference: casts, opens, sales, two travel legs per trip, and two calls for each of the 16 purchases.

- [x] **Step 1: Write the failing tests**

```ts
it('takes the middle value of an odd list and averages the middle pair of an even list');
it('reads the 10th and 90th percentile like the reference'); // 1..20 -> 3 and 19
it('formats 300 as "5 min", 3725 as "1 h 02 min", 17875.9 as "4 h 57 min"');
it('summarizes only the players who finished and reports how many did');
it('prints the 16 steps and the totals');
it('prints the per cast table with --stages');
it('exits with code 1 on an unknown flag, a detector level of 4, and a player count of 0');
```

- [x] **Step 2: Run** the tests and confirm they fail.
- [x] **Step 3: Implement** both modules and add the simulator section to `README.md`.
- [x] **Step 4: Verify the whole workspace.** `pnpm lint`, `pnpm typecheck`, `pnpm build`, and `pnpm test` exit 0 from the repository root, and `pnpm --filter @deeppull/economy-sim start` prints medians within 5 percent of PRD 9.2.
- [ ] **Step 5: Commit** `feat(economy-sim): add the report and the CLI`.

---

## Execution notes

Executed inline on November 11, 2026. Every step is done except the commit steps, which wait for the developer's approval. The tests of all three tasks were written first and watched failing in one run, then each task was implemented in order.

Result of `pnpm --filter @deeppull/economy-sim start` (500 players, seed 20261111), next to the reference run behind PRD 9.2:

| Measure                    | TypeScript                          | Python reference                    |
| -------------------------- | ----------------------------------- | ----------------------------------- |
| Final level, median        | 4 h 54 min                          | 4 h 57 min                          |
| Final level, 10th and 90th | 3 h 40 min, 6 h 19 min              | 3 h 45 min, 6 h 15 min              |
| Casts                      | 374                                 | 373                                 |
| Container openings         | 47                                  | 48                                  |
| Round trips                | 25                                  | 25                                  |
| Fuel, coins                | 2,500                               | 2,538                               |
| Transactions               | 528.5                               | 530                                 |
| Outcome shares             | 0.180, 0.094, 0.040, 0.675, 0.010   | 0.181, 0.095, 0.041, 0.673, 0.010   |
| Fishing income per minute  | 28.9 at the start, 552.0 at the end | 28.9 at the start, 552.0 at the end |

Where the code differs from the text above, the code is right:

- `fishingBlend` returns coins and grams per minute; `fishingIncomePerMinute` is its coin part. `PRD_STAGES` lives in `analytics.ts` and feeds `--stages`.
- `drawSeed` in `random.ts` derives a player's seed, and `STEP_COUNT` is exported from `simulator.ts`.
- `formatReport(summary, detectorLevel)` takes the detector level as its second argument.
- The three CLI failure tests also require the usage text, because a missing CLI file exits with code 1 too.

Open questions for the developer:

- **Valuable signal by detector level.** The "What changed" table of the PRD says the valuable signal appears at level 3 only, while section 8.9 and the reference (`VALUABLE_SIGNAL_LEVEL = 1`) give every level the three signals. The simulator follows the reference through `ASSUMPTIONS.valuableSignalLevel`. The contract plan needs the answer before `scan` is written.
- **Extensions.** Treasure maps, missions, the Bomb Disposal Kit, and Quarry contention (PRD validation item 8) are not modeled yet.
