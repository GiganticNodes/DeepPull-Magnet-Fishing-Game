# Foundation and Game Data Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up the Deep Pull monorepo and ship `@deeppull/game-data`: every number of PRD sections 5, 8, 9, 10, and 11 as typed data, the generated lake zone and container tables, build failing validation, and JSON codegen.

**Architecture:** A pnpm workspace orchestrated by Turborepo. `@deeppull/config` holds the shared TypeScript, ESLint, and Prettier presets plus a repository text check. `@deeppull/game-data` is plain ESM TypeScript with no runtime dependencies: authored data in `src/`, pure table builders in `src/tables/`, and a codegen CLI that Node 24 runs straight from source (native type stripping), so codegen never reads stale build output.

**Tech Stack:** Node.js 24, pnpm 10.19.0, Turborepo 2.11.10, TypeScript 5.9.3, Vitest 5.1.0, ESLint 10.14.0 with typescript-eslint 8.72.1, Prettier 3.9.10.

**Spec:** `docs/PRD.md` (version 2.0) and `CLAUDE.md`. Executors read both.

## Roadmap

The PRD covers several independent subsystems, so it is split into one plan per subsystem. Each plan is written when the previous one is done, because it builds on measured results. Order follows PRD section 17 and `CLAUDE.md` section 18.

| #   | Plan                                 | Delivers                                                                                                                                                                                    |
| --- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Foundation and game data (this plan) | Monorepo, CI, shared config, `@deeppull/game-data` with tables, validation, JSON codegen                                                                                                    |
| 2   | Economy simulator                    | `tools/economy-sim`: per cast analytics (PRD 9.3) and the Monte Carlo progression (PRD 9.2)                                                                                                 |
| 3   | Contracts core loop                  | FHEVM template adoption, Solidity emitter, `FheLookup`, register, session, travel, tow, cast, sell, purchases, ACL and constant work tests, `HCU.md`, `GAS.md`, Sepolia deployment pipeline |
| 4   | Contracts remaining systems          | Containers, detector, treasure maps, Bomb Disposal Kit, missions, cosmetics, museum, reveal, `verifyRecord`                                                                                 |
| 5   | Client core loop                     | `@deeppull/fhe-client`, `@deeppull/ui`, `apps/web`: providers, session account, permit, transaction state machine, world blockout, driving, travel, fishing flow, HUD                       |
| 6   | Town and knowledge                   | Counters, inventory, tutorial, journal, private knowledge layer, dialogue data, `tools/demo-bot`                                                                                            |
| 7   | Endgame and world life               | Museum, notice board, presence, leaderboards, Verification page, badges, day and night, weather, performance pass                                                                           |
| 8   | Assets and audio                     | `tools/asset-pipeline`, asset batches A to C, SFX and music                                                                                                                                 |
| 9   | Season operations                    | Showcase season, reveal, live season, judge wallets, documentation, submission                                                                                                              |

## Global Constraints

- Development OS is Windows. Every script must run in PowerShell and on `ubuntu-latest`. The checkout path contains spaces.
- Node.js 24 (`.nvmrc`), pnpm pinned through `packageManager`, exact dependency versions, committed `pnpm-lock.yaml`.
- TypeScript `strict: true`, no `any`, no non null assertion without a comment explaining why.
- Package names use the `@deeppull/` scope. Cross package imports go through package entry points only.
- Everything in the repository is native level English. The em dash character is forbidden everywhere.
- Line endings are LF. File names are kebab case.
- Item, lake, odds, price, upgrade, fuel, mission, museum, and cosmetic numbers live only in `packages/game-data/src/`.
- Item codes are stable: direct items 1 to 48 ordered by tier, containers 49 to 57, hazards 58 to 61, container contents 101 to 124, 0 means Empty.
- All authored odds are integers over 256. Lake zone tables use 65,536 slots, largest remainder rounding, at least one slot per entry, and the entry order of PRD section 8.5.
- Codegen fails the build if a lake could spawn an item its allowed tools cannot lift at magnet level 3, if a weight table does not sum to 256, or if an outcome word field overflows its bits.
- Before any install, resolve with `pnpm install --lockfile-only` and check the lockfile against the developer's package denylist. Dependency lifecycle scripts stay disabled. Versions younger than seven days are not resolved (`minimumReleaseAge`).
- Commit steps run only after the developer has approved committing in the session.

## Review Focus

1. **Checkout path with spaces and dots.** The codegen CLI must write to the right folder when the repository lives under a path such as `E:\Personal Project\1. Zama Protocol Project\...`. Pinned by the CLI test in Task 6.
2. **Byte identical generated files on Windows and Linux.** Generated JSON uses LF, a trailing newline, and a stable key and entry order, so CI on both systems and every developer produce the same bytes. Pinned in Task 6.
3. **An entry whose share is below one slot.** It still gets one slot and the table still totals 65,536. The current data never hits this (the rarest entry holds 8 slots), so it is pinned with synthetic weights in Task 4.
4. **Roll boundaries.** Rolls 0 and 65,535, every lower bound, and the roll just below each lower bound resolve to the right entry; a fractional or out of range roll throws. Pinned in Task 4.
5. **A catalog edit that breaks liftability.** Raising an item's weight above its class level 3 capacity, or giving a lake weight for a class it does not allow, must fail codegen with a message that names the lake and the item. Pinned in Task 6.

---

### Task 1: Workspace scaffold, shared config, and CI

**Files:**

- Create: `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `.npmrc`, `.nvmrc`, `.gitattributes`, `.editorconfig`, `.gitignore`, `.prettierignore`, `prettier.config.mjs`, `README.md`, `CREDITS.md`, `.github/workflows/ci.yml`
- Create: `packages/config/package.json`, `packages/config/tsconfig/base.json`, `packages/config/tsconfig/node.json`, `packages/config/eslint/base.mjs`, `packages/config/prettier/index.mjs`, `packages/config/eslint.config.mjs`
- Create: `packages/config/src/check-text.mjs`, `packages/config/bin/check-text.mjs`
- Test: `packages/config/test/check-text.test.mjs`

**Interfaces:**

- Produces: `@deeppull/config/tsconfig/base.json`, `@deeppull/config/tsconfig/node.json`, `@deeppull/config/eslint` (default export: flat config array), `@deeppull/config/prettier` (default export: Prettier options), bin `deeppull-check-text`.
- Produces: `findForbiddenCharacters(text: string): { line: number; column: number; name: string }[]` in `packages/config/src/check-text.mjs`.
- Produces root scripts: `dev`, `build`, `test`, `lint`, `typecheck`, `format`. Turbo tasks: `build` (depends on `^build`), `codegen`, `typecheck`, `lint`, `test` (each depends on `^build`), `dev`.

Decisions:

- `packageManager` is `pnpm@10.19.0`. Dev dependencies, exact: `turbo` 2.11.10, `prettier` 3.9.10, `typescript` 5.9.3, `eslint` 10.14.0, `@eslint/js` 10.0.1, `typescript-eslint` 8.72.1, `globals` 17.14.0, `@types/node` 24.19.2, `vitest` 5.1.0, `rimraf` 6.1.4.
- `pnpm-workspace.yaml` lists `apps/*`, `packages/*`, `tools/*` and sets `minimumReleaseAge: 10080`. `.npmrc` sets `save-exact=true` and `engine-strict=true`.
- `tsconfig/base.json`: `target` and `lib` ES2024, `module` and `moduleResolution` NodeNext, `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `rewriteRelativeImportExtensions`, `isolatedModules`, `declaration`, `sourceMap`, `skipLibCheck`. Relative imports carry the `.ts` extension so Node can run sources directly.
- ESLint preset: `@eslint/js` recommended plus typescript-eslint `strictTypeChecked` and `stylisticTypeChecked` with `projectService`; `@typescript-eslint/no-explicit-any` and `@typescript-eslint/no-non-null-assertion` are errors; ignores `dist/`, `generated/`, `coverage/`.
- Prettier preset: `printWidth` 100, `singleQuote`, `trailingComma: 'all'`, `endOfLine: 'lf'`.
- The text check lists files with `git ls-files --cached --others --exclude-standard`, skips binary extensions, and reports every em dash (U+2014) with file, line, and column. Exit code 1 when any is found.
- Root `lint` runs `turbo run lint`, then `prettier --check .`, then `deeppull-check-text`.
- CI: `actions/checkout@v7`, `pnpm/action-setup@v6`, `actions/setup-node@v7` with `node-version-file: .nvmrc` and the pnpm cache; matrix `windows-latest` and `ubuntu-latest`; steps `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test`.

- [x] **Step 1: Write the failing test** in `packages/config/test/check-text.test.mjs` (Node test runner)

```js
test('reports an em dash with its position', () => {
  assert.deepEqual(findForbiddenCharacters('ok\nbad \u2014 dash'), [
    { line: 2, column: 5, name: 'em dash (U+2014)' },
  ]);
});
test('accepts hyphens and en dashes', () => {
  assert.deepEqual(findForbiddenCharacters('a - b, c-d, 1\u20132'), []);
});
```

- [x] **Step 2: Run** `node --test packages/config/test` and confirm it fails because the module does not exist.
- [x] **Step 3: Create the root files and `packages/config`** as decided above, then run `git init -b main`.
- [x] **Step 4: Resolve and audit dependencies.** Run `pnpm install --lockfile-only`, check `pnpm-lock.yaml` against the denylist, then `pnpm install --frozen-lockfile`.
- [x] **Step 5: Verify.** `pnpm lint`, `pnpm typecheck`, `pnpm build`, and `pnpm test` all exit 0; the text check test passes.
- [ ] **Step 6: Commit** `chore(repo): scaffold monorepo, shared config, and CI`.

---

### Task 2: Core domain data and the catalog

**Files:**

- Create: `packages/game-data/package.json`, `tsconfig.json`, `tsconfig.build.json`, `eslint.config.mjs`, `vitest.config.ts`, `turbo.json`
- Create: `packages/game-data/src/types.ts`, `tiers.ts`, `tools.ts`, `vehicles.ts`, `world.ts`, `odds.ts`, `rules.ts`, `index.ts`
- Create: `packages/game-data/src/catalog/items.ts`, `hazards.ts`, `containers.ts`, `contents.ts`, `index.ts`
- Test: `packages/game-data/test/catalog.test.ts`, `tools.test.ts`, `world.test.ts`

**Interfaces:**

- Produces types: `TierIndex` (0 to 5), `ToolClass` (1 to 4), `MagnetLevel` (1 to 3), `LakeId` (1 to 4), `LocationId` (0 or `LakeId`), `ZoneId` (0 Shore, 1 Mid, 2 Deep), and the arrays `TIER_INDICES`, `TOOL_CLASSES`, `MAGNET_LEVELS`, `LAKE_IDS`, `ZONE_IDS`.
- Produces `TIERS: readonly Tier[]` with `{ index, name, color, itemBaseValue, contentValue, museumPoints, setBonus }`.
- Produces `magnetCapacityGrams(toolClass, level): number`, `minTool(grams): { toolClass: ToolClass; level: MagnetLevel } | undefined`, `MAGNET_LEVEL_PRICES`, `CABLE_LEVEL_PRICES`, `MIN_CAST_INTERVAL_SECONDS`, `CAST_CYCLE_TARGET_SECONDS`, `CLASS_VALUE_MULTIPLIER`, `STRAIN_ALMOST_FACTOR = 2`, `STRAIN_HEAVY_FACTOR = 8`.
- Produces `VEHICLES: readonly Vehicle[]` with `{ vehicleClass, name, toolName, price, tankUnits, fuelPerKm, towFee }`, `cargoCapacityGrams(vehicleClass, level): number`, `CARGO_LEVEL_PRICES`.
- Produces `GRID_SIZE = 12`, `CELL_COUNT = 144`, `CELL_COOLDOWN_SECONDS = 900`, `ZONES`, `LOCATIONS: readonly Location[]` with `{ id, name, distanceMeters, shared, toolClasses, permitPrice }`, `cellIndex(x, y)`, `cellRing(cell)`, `cellZone(cell): ZoneId`, `isToolAllowed(lakeId, toolClass)`, `toolMask(lakeId)`, `roadMeters(from, to)`, `travelSeconds(from, to)`, `fuelUnits(from, to, vehicleClass)`, `TRAVEL_SECONDS_PER_KM = 45`, `DRIVE_SECONDS_PER_KM = 72`, `TOW_TIME_FACTOR = 2`.
- Produces `WEIGHT_DENOMINATOR = 256`, `ROLL_SLOTS = 65536`, `ZONE_CATEGORY_WEIGHTS`, `ZONE_TIER_WEIGHTS`, `LAKE_CLASS_WEIGHTS`.
- Produces `STARTING_COINS = 50`, `PLAYER_CAP = 32`, `SESSION_MAX_SECONDS`, `RECORD_REVEAL_BATCH_MAX = 40`, `LIVE_SEASON_SECONDS`, `SHOWCASE_SEASON_SECONDS`.
- Produces catalog: `DIRECT_ITEMS`, `HAZARDS`, `CONTAINERS`, `CONTAINER_CONTENTS`, each entry tagged `kind: 'item' | 'hazard' | 'container' | 'content'`; `LakebedEntry = DirectItem | Hazard | Container`; `LAKEBED_ENTRIES` (61, ascending code); `lakebedEntryByCode(code)`; `itemSellPrice(item)`; `entryWordValue(entry)` (sell price for items, 0 for containers, penalty for hazards); `HAZARD_PENALTY_BY_CLASS`; `contentCode(tier, variant)`; `contentValue(code)`; `TREASURE_MAP_CODE = 116`; `CODE_RANGES`.

Decisions:

- Weights are stored in grams, distances in meters, so every on chain quantity is an integer. `travelSeconds` is `floor(meters * 45 / 1000)`, the natural Solidity integer division (Town to Forest Lake is 67 s, not 67.5). `fuelUnits` is `meters * fuelPerKm / 1000` and must be an integer for every pair.
- `minTool` scans classes then levels in ascending order and returns the first capacity that is at least the weight.
- `game-data` scripts: `build` (`tsc -p tsconfig.build.json`), `codegen` (`node src/codegen/cli.ts`), `test` (`vitest run`), `typecheck`, `lint`, `clean`. Package `turbo.json` makes `build` depend on `codegen`.

- [x] **Step 1: Write the failing tests**

```ts
// catalog.test.ts
const PRD_PRICES = [
  2, 2, 2, 2, 2, 6, 6, 6, 16, 16, 40, 8, 8, 8, 8, 8, 24, 24, 24, 24, 64, 64, 160, 25, 25, 25, 25,
  75, 75, 75, 200, 200, 500, 80, 80, 240, 240, 640, 640, 1600, 300, 900, 2400, 6000, 1200, 3600,
  9600, 24000,
];
// "class.level" per code 1..61, PRD sections 10.1 to 10.3
const PRD_MIN_TOOLS =
  '1.1 1.1 1.1 1.1 1.1 2.1 2.1 2.2 3.1 3.1 4.1 1.1 1.1 1.1 1.1 1.1 2.1 2.1 2.1 2.2 3.1 3.2 4.1 ' +
  '1.1 1.1 1.1 1.2 2.1 2.1 2.2 3.1 3.1 4.1 1.1 1.2 2.1 2.1 3.3 3.3 4.1 1.1 2.2 3.1 4.2 1.2 2.2 ' +
  '3.3 4.3 1.1 1.3 2.2 2.1 2.3 3.1 3.3 4.1 4.2 1.1 1.3 2.1 4.1';

it('has 48 items, 9 containers, 4 hazards, 24 contents with contiguous codes');
// codes 1..48, 49..57, 58..61, 101..124; item tiers never decrease with the code;
// tier >= 3 exactly for codes 34..48; contentCode(tier, variant) === 101 + tier * 4 + variant
it('derives every sell price of PRD 10.1', () =>
  expect(DIRECT_ITEMS.map(itemSellPrice)).toEqual(PRD_PRICES));
it('derives every minimum tool of PRD 10', () =>
  expect(LAKEBED_ENTRIES.map((e) => fmt(minTool(e.grams))).join(' ')).toBe(PRD_MIN_TOOLS));
it('keeps every entry inside its own class', () =>
  LAKEBED_ENTRIES.forEach((e) => expect(minTool(e.grams)?.toolClass).toBe(e.toolClass)));
it('prices contents by tier and the map at zero');
// contentValue(101) 5, (105) 25, (109) 80, (113) 300, (116) 0, (117) 1200, (121) 5000

// world.test.ts
it('splits 144 cells into 80 Shore, 48 Mid, 16 Deep');
it('computes travel', () => {
  expect(travelSeconds(0, 1)).toBe(36);
  expect(travelSeconds(0, 2)).toBe(67);
  expect(travelSeconds(1, 2)).toBe(103);
  expect(travelSeconds(0, 4)).toBe(112);
});
it('charges 50, 150, 400 fuel for a Quarry round trip', () =>
  expect([2, 3, 4].map((v) => 2 * fuelUnits(0, 4, v))).toEqual([50, 150, 400]));
it('gives every fuelled vehicle a 20 km range'); // tankUnits / fuelPerKm === 20
it('allows classes 1,2,3 / 1,2 / 1,2,3,4 / 1,2,3,4 at lakes 1 to 4 and shares only lake 4');

// tools.test.ts
it('matches PRD 8.2 capacities in grams');
// [[2000,3500,5000],[10000,17000,25000],[45000,70000,100000],[400000,900000,1500000]]
it('matches PRD 9.4 cargo capacities in grams');
// [[15000,22000,30000],[150000,225000,300000],[600000,900000,1200000],[2000000,3000000,4000000]]
```

- [x] **Step 2: Run** `pnpm --filter @deeppull/game-data test` and confirm the tests fail on missing modules.
- [x] **Step 3: Author the data** from PRD sections 5.1, 5.2, 8.2, 8.3, 8.5, 9.1, 9.4, 9.5, 10, and 11.2, and implement the helpers listed under Interfaces.
- [x] **Step 4: Run** the tests, `typecheck`, and `lint` for the package; all pass.
- [ ] **Step 5: Commit** `feat(game-data): add core domain data and the item catalog`.

---

### Task 3: Shop, progression, detector, missions, museum, cosmetics

**Files:**

- Create: `packages/game-data/src/shop.ts`, `detector.ts`, `missions.ts`, `museum.ts`, `cosmetics.ts`
- Modify: `packages/game-data/src/index.ts`
- Test: `packages/game-data/test/shop.test.ts`, `systems.test.ts`

**Interfaces:**

- Consumes: Task 2 data.
- Produces `SKU_FAMILY = { magnet: 1, vehicle: 2, cable: 3, permit: 4, cargo: 5, detector: 6, bombKit: 7, fuel: 8, cosmetic: 9 }`; a SKU is `family * 256 + index` (fits `uint16`). Index: magnet and cargo `(class - 1) * 4 + level` for levels 2 and 3; vehicle and fuel the class 2 to 4; cable the level 2 to 3; permit the lake id 2 to 4; detector the level 1 to 3; Bomb Disposal Kit 0; cosmetic its id.
- Produces `magnetSku`, `vehicleSku`, `cableSku`, `permitSku`, `cargoSku`, `detectorSku`, `BOMB_KIT_SKU`, `fuelSku`, `cosmeticSku`, `SHOP_ITEMS: readonly ShopItem[]` with `{ sku, family, index, label, price, seller }`, `shopItemBySku(sku)`, `MAIN_PROGRESSION: readonly number[]` (the 16 SKUs of PRD 9.2 in order), `BOMB_KIT_PRICE = 2500`, `FUEL_PRICE_PER_UNIT = 1`.
- Produces `DETECTOR_LEVELS` with `{ level, name, radius, maxCharges, rechargeSeconds, price }`, `DETECTOR_SIGNAL = { nothing: 0, metal: 1, valuable: 2 }`.
- Produces `MISSIONS` with `{ id, title, counter, target }`, `missionsForDay(day): [number, number, number]`, `MISSION_REWARD_BY_CLASS`.
- Produces `museumEntryPoints(code)`, `MUSEUM_CONTAINER_POINTS = 10`, `MUSEUM_HAZARD_POINTS = 10`, `COLLECTION_SIZE = 85`, `completeCollectionPoints()`.
- Produces `COSMETICS` with `{ id, category, name, price, seller, vehicleClass? }` (ids 1 to 30: hats 1 to 3, vests 4 to 5, boots 6, paints `7 + (vehicleClass - 1) * 3 + finish`, stickers 19 to 26, magnet skins 27 to 30), `COSMETIC_SLOTS` (0 hat, 1 vest, 2 boots, 3 to 6 paint per vehicle, 7 to 10 sticker per vehicle, 11 magnet skin), `COSMETIC_SLOT_BITS = 5`.

- [x] **Step 1: Write the failing tests**

```ts
it('sums the main progression to 34,280 in PRD order', () => {
  expect(MAIN_PROGRESSION.map((s) => shopItemBySku(s).price)).toEqual([
    80, 160, 240, 650, 450, 550, 700, 850, 1000, 1800, 2200, 2600, 2800, 4800, 6400, 9000,
  ]);
});
it('totals cargo upgrades 22,000, detector 7,900, kit 2,500, cosmetics 107,400');
it('gives every shop item a unique SKU below 65,536 and a seller');
it('rotates missions', () => {
  expect(missionsForDay(0)).toEqual([0, 2, 4]);
  expect(missionsForDay(1)).toEqual([1, 3, 5]);
  expect(missionsForDay(7)).toEqual([1, 3, 5]);
});
it('rewards missions 100, 300, 900, 2000 by class');
it('scores a complete collection at 3,312 points', () =>
  expect(completeCollectionPoints()).toBe(3312));
it('defines detector levels', () =>
  expect(DETECTOR_LEVELS.map((d) => [d.radius, d.maxCharges, d.rechargeSeconds, d.price])).toEqual([
    [1, 2, 1800, 400],
    [2, 2, 1800, 1500],
    [2, 3, 900, 6000],
  ]));
it('packs 12 cosmetic slots of 5 bits into 64 bits and keeps ids at most 30');
```

- [x] **Step 2: Run** the tests and confirm they fail.
- [x] **Step 3: Author the data** from PRD sections 8.9, 8.13, 8.17, 8.18, 9.2, and 9.4.
- [x] **Step 4: Run** tests, `typecheck`, and `lint`; all pass.
- [ ] **Step 5: Commit** `feat(game-data): add shop, detector, missions, museum, and cosmetics`.

---

### Task 4: Outcome word, apportionment, and lake zone tables

**Files:**

- Create: `packages/game-data/src/tables/outcome-word.ts`, `apportion.ts`, `lake-tables.ts`
- Modify: `packages/game-data/src/index.ts`
- Test: `packages/game-data/test/tables/outcome-word.test.ts`, `apportion.test.ts`, `lake-tables.test.ts`

**Interfaces:**

- Produces `packOutcomeWord({ code, grams, value }): bigint` (value in bits 32 to 55, grams in bits 8 to 31, code in bits 0 to 7; throws `RangeError` on overflow or a non integer field) and `unpackOutcomeWord(word): { code, grams, value }`.
- Produces `Fraction = { num: bigint; den: bigint }` and `apportion(weights: readonly Fraction[], totalSlots: number, minSlots: number): number[]`.
- Produces `TableInputs = { items, hazards, containers, zoneCategoryWeights, zoneTierWeights, lakeClassWeights }`, `DEFAULT_TABLE_INPUTS`, `LakeZoneEntry = { code, kind: 'empty' | 'hazard' | 'item' | 'container', lowerBound, slots, word }`, `LakeZoneTable = { lakeId, zone, entries, tMetal, tValuable, tTreasure }`, `buildLakeZoneTable(inputs, lakeId, zone)`, `getLakeZoneTable(lakeId, zone)` (memoized over the default inputs), `LAKE_ZONE_TABLES` (12 tables, lake then zone), `lookupPlain(lakeId, zone, roll): LakeZoneEntry`.

Algorithm (PRD 8.5; the signature does not determine it):

```
p(Empty)      = cat.empty/256 + sum over classes c without any hazard in the catalog of cat.hazard/256 * classW[c]/256
p(hazard h)   = cat.hazard/256 * classW[c]/256 / |pool|      pool = hazards of class c homed at the lake, else all of class c
p(container k)= cat.container/256 * classW[c]/256 / |pool|   same pool rule; an empty global pool is an error
p(item i)     = cat.item/256 * classW[c]/256 * tierW[t]/256 / |pool|   pool = items of (c, t) homed at the lake, else all of (c, t)
entries with probability 0 are dropped; probabilities are exact fractions and must sum to 1
order: Empty, hazards, items of tiers 0 to 2, Rare items, containers, Epic items, Legendary items; ascending code inside a group
slots = apportion(probabilities, 65536, 1); lowerBound is the running sum
tMetal = first non Empty lower bound; tValuable = first Rare lower bound; tTreasure = first Epic lower bound

apportion: every positive weight whose exact quota is below minSlots receives minSlots and leaves the pool;
repeat on the remaining slots until no such weight is left; then floor each quota and hand the leftover
slots to the largest remainders, ties going to the lower index. A weight of zero is an error.
```

- [x] **Step 1: Write the failing tests**

```ts
// outcome-word.test.ts
it('packs the Steam Tractor', () =>
  expect(packOutcomeWord({ code: 48, grams: 1_200_000, value: 24_000 })).toBe(
    (24_000n << 32n) | (1_200_000n << 8n) | 48n,
  ));
it('round trips every catalog entry');
it('throws RangeError for code 256, grams 2 ** 24, value 2 ** 24, and for 1.5');

// apportion.test.ts
it('gives a sub slot weight one slot and keeps the total', () => {
  const slots = apportion([frac(1, 1_000_000), frac(499_999, 1_000_000), frac(1, 2)], 65536, 1);
  expect(slots[0]).toBe(1);
  expect(slots.reduce((a, b) => a + b)).toBe(65536);
});
it('hands leftovers to the largest remainders, lower index first on ties');
// apportion([1/3, 1/3, 1/3], 10, 1) -> [4, 3, 3]
it('rejects a zero weight and a total below the minimum demand');

// lake-tables.test.ts
it('has 42, 27, 48, 45 entries per zone for lakes 1 to 4');
it('totals 65,536 slots with strictly increasing lower bounds starting at 0');
it('holds 8 slots in its rarest entry'); // minimum over all 12 tables
it('orders entries Empty, hazards, Junk to Uncommon, Rare, containers, Epic, Legendary');
it('puts tMetal at 13456, 13312, 14176, 14560 in the Shore zone of lakes 1 to 4');
it('makes 14.3%, 21.7%, 30.3% of rolls valuable in Shore, Mid, Deep of every lake');
// ((65536 - tValuable) / 655.36).toFixed(1)
it('contains only classes with weight at that lake');
it('resolves rolls 0, 65535, every lower bound, and the roll below it');
it('throws RangeError for rolls -1, 65536, and 0.5');
it('packs each word from the catalog entry: containers carry value 0, hazards their penalty');
```

- [x] **Step 2: Run** the tests and confirm they fail.
- [x] **Step 3: Implement** the three modules.
- [x] **Step 4: Run** tests, `typecheck`, and `lint`; all pass.
- [ ] **Step 5: Commit** `feat(game-data): generate lake zone tables with plaintext lookup`.

---

### Task 5: Container tables

**Files:**

- Create: `packages/game-data/src/tables/container-tables.ts`
- Modify: `packages/game-data/src/index.ts`
- Test: `packages/game-data/test/tables/container-tables.test.ts`

**Interfaces:**

- Consumes: `CONTAINERS`, `TIERS`, `TREASURE_MAP_CODE`.
- Produces `ContainerTable = { code, thresholds: readonly [number, number, number, number, number], packedThresholds: bigint }`, `CONTAINER_TABLES`, `CONTAINER_THRESHOLD_BITS = 9`, `containerTierForRoll(table, tierRoll): TierIndex`, `containerExpectedCoins(container): number`, `containerMapChance(container): number`.

Decisions: threshold `i` is the cumulative weight of tiers 0 to `i`; the tier index is the number of thresholds the 8 bit tier roll has reached (`roll >= threshold`); `packedThresholds` holds threshold `i` at bit `9 * i`.

- [x] **Step 1: Write the failing tests**

```ts
it('builds cumulative thresholds', () => {
  expect(table(49).thresholds).toEqual([64, 176, 232, 252, 256]);
  expect(table(57).thresholds).toEqual([0, 30, 90, 170, 230]);
});
it('never rolls Legendary from a Tin Coin Box or Junk from a Vault Safe');
it('rolls each tier as often as its weight over all 256 tier rolls');
it('matches the expected coins of PRD 10.3', () =>
  expect(CONTAINERS.map((c) => Math.round(containerExpectedCoins(c)))).toEqual([
    66, 89, 143, 144, 223, 297, 371, 649, 881,
  ]));
it('matches the map chances of PRD 10.3', () =>
  expect(CONTAINERS.map((c) => (containerMapChance(c) * 100).toFixed(1))).toEqual([
    '2.0',
    '2.1',
    '3.1',
    '3.3',
    '4.3',
    '5.1',
    '5.9',
    '7.2',
    '7.8',
  ]));
it('unpacks packedThresholds back into the five thresholds');
```

- [x] **Step 2: Run** the tests and confirm they fail.
- [x] **Step 3: Implement** the module.
- [x] **Step 4: Run** tests, `typecheck`, and `lint`; all pass.
- [ ] **Step 5: Commit** `feat(game-data): add container tier tables`.

---

### Task 6: Validation and JSON codegen

**Files:**

- Create: `packages/game-data/src/validate.ts`, `packages/game-data/src/codegen/emit-json.ts`, `packages/game-data/src/codegen/cli.ts`
- Modify: `packages/game-data/src/index.ts`, `README.md`
- Test: `packages/game-data/test/validate.test.ts`, `packages/game-data/test/codegen.test.ts`

**Interfaces:**

- Consumes: everything above.
- Produces `ValidationInputs = TableInputs & { locations, magnetCapacityGrams }`, `DEFAULT_VALIDATION_INPUTS`, `validateGameData(inputs?): string[]` (one message per problem, empty when valid), `assertGameDataValid(inputs?): void`.
- Produces `buildGeneratedFiles(): readonly { path: string; content: string }[]` for `lake-tables.json`, `container-tables.json`, `catalog.json`, and `writeGeneratedFiles(outDir: string): string[]`.
- Produces the CLI `node src/codegen/cli.ts [--out <dir>]`, default `<package>/dist/generated`, exit code 1 with the problem list when validation fails.
- Produces package exports `.` and `./generated/*.json`.

Decisions:

- Checks: each zone category row, zone tier row, lake class row, and container tier row sums to 256; a lake class weight above zero requires the class to be allowed at that lake; every entry of every lake zone table weighs at most the level 3 capacity of the strongest allowed class and of its own class; every outcome word field fits; codes are unique and inside their ranges; every table has `tTreasure < 65536`; `fuelUnits` is an integer for every pair.
- JSON: two space indent, LF, trailing newline, `bigint` as lowercase `0x` strings, arrays in ascending code or id order. Paths are resolved with `fileURLToPath(import.meta.url)`.
- The Solidity emitter joins this CLI in the contracts plan, next to the code that compiles and tests its output.

- [x] **Step 1: Write the failing tests**

```ts
// validate.test.ts
it('accepts the shipped data', () => expect(validateGameData()).toEqual([]));
it('rejects a weight row that sums to 255'); // message names the table and the row
it('rejects a class weight at a lake that does not allow the class');
// lakeClassWeights[2] = [144, 100, 12, 0] -> message contains 'Forest Lake' and 'class 3'
it('rejects an item heavier than the level 3 capacity of its class');
// Fort Cannon at 100_001 g -> message contains 'Fort Cannon' and the lake name
it('rejects a value that overflows 24 bits');
it('rejects a duplicate code');

// codegen.test.ts
it('emits deterministic LF only JSON with a trailing newline');
// two calls return equal content; no '\r'; content.endsWith('\n')
it('emits 12 lake tables whose words parse back to the catalog');
it('writes into an output folder whose path contains spaces', () => {
  const out = path.join(mkdtempSync(path.join(tmpdir(), 'deep pull ')), 'generated files');
  execFileSync(process.execPath, [cliPath, '--out', out]);
  expect(readdirSync(out).sort()).toEqual([
    'catalog.json',
    'container-tables.json',
    'lake-tables.json',
  ]);
});
```

- [x] **Step 2: Run** the tests and confirm they fail.
- [x] **Step 3: Implement** validation, the emitter, and the CLI; add the package section to `README.md`.
- [x] **Step 4: Verify the whole workspace.** `pnpm lint`, `pnpm typecheck`, `pnpm build`, and `pnpm test` exit 0 from the repository root; `packages/game-data/dist/generated/` holds the three JSON files.
- [ ] **Step 5: Commit** `feat(game-data): add validation and JSON codegen`.

---

## Execution notes

Executed inline on November 11, 2026. Every step is done except the commit steps, which wait for the developer's approval. Where the code differs from the text above, the code is right:

- **Lazy tables.** `lakeZoneTables()` and `getLakeZoneTable()` replace the `LAKE_ZONE_TABLES` constant, and `containerTables()` and `containerTableByCode()` replace `CONTAINER_TABLES`. Importing the package must never throw on a broken catalog before validation can report it.
- **Lookup names.** A vehicle is read with `vehicleByClass`, a lake with `lakeById`. `Level` is the upgrade level type, with the aliases `MagnetLevel`, `CableLevel`, and `CargoLevel`. `Seller` lives in `types.ts`.
- **Validation inputs.** `ValidationInputs` carries `lakes` and `vehicles` in place of `locations`.
- **Codegen writer.** The file writer lives in `src/codegen/cli.ts`. `emit-json.ts` is not exported from the package entry, so the entry stays free of `node:fs` for the browser.
- **Extra modules.** `src/util.ts` (`itemAt`), plus `sumFractions`, `fraction`, `lookupInTable`, `packContainerThresholds`, and `unpackContainerThresholds`.
- **Forbidden characters in code.** The text check builds the em dash with `String.fromCodePoint(0x2014)`. A written escape sequence can land in a file as the literal character.
- **Prettier scope.** `CLAUDE.md` and `docs/PRD.md` are listed in `.prettierignore` and kept byte for byte. Reformatting them is the developer's call.
- **Map chance oracle.** The Wooden Chest map chance is exactly 3.125%, which rounds to 3.1 in the PRD and to 3.2 in JavaScript, so that test compares numbers within half of the last printed digit.

Evidence beyond the planned tests: the per cast table of PRD 9.3 (7 stages, 35 numbers) was recomputed from the built package and matches, and the built declarations type check from a consumer that does not enable `allowImportingTsExtensions`.

Not verified here: the CI workflow has never run, because the repository has no remote yet.
