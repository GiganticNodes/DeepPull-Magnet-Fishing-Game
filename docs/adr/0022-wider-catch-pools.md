# 0022: Wider catch pools

- Status: accepted
- Date: 2026-12-09

## Context

Players reported that fishing keeps giving the Wrench and the Old Dagger. The catalog explains it. Within a (lake, class, tier) combination the probability is split across the items at home in that lake (PRD 8.5), and at Shore an item the level 1 magnet lifts weighs 4 against 1. Wrench (Common) and Old Dagger (Rare) were at home in every lake, and Village Pond had no other class 1 item of at most 2 kg in Common or Rare, so at Village Pond Shore the Wrench was 18.4% of all rolls and the Old Dagger 11.1%, the two most frequent finds. In the beginner table of the first 15 casts they were 21.9% and 19.8%. Quarry Lake had one class 1 item per tier, so every tier there gave the same find.

The developer asked for more variety: every lake's class 1 pool should hold at least three items in Common, Uncommon, and Rare and at least two in Epic and Legendary, each lake with its own character, every item ferromagnetic and realistic, every class 1 item at most 2 kg (the rope level 1 capacity), and the Wrench and the Old Dagger narrowed to one or two home lakes each. Tier weights, category weights, and prices per tier stay as they are.

## Decision

**39 new direct items, codes 62 to 100.** Codes are stable and never renumbered (CLAUDE.md section 8), and codes 49 to 61 are taken by the containers and the hazards, so the new items form a second item block after the hazards. Each block is ordered by tier. The content codes stay at 101 to 124, so codes 62 to 100 were the room left below them. The new items, by lake (class 1 unless noted):

| Lake                                         | New items                                                                                                                                                                                                                                                                |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Village Pond (old garden and farmhouse)      | Garden Trowel, Enamel Kettle, Garden Shears (Common); Lion Door Knocker, Antique Coffee Grinder, Wrought Iron Candlestick (Rare); Mechanical Coin Bank (Epic); Flintlock Pistol (Legendary); class 2: Rusty Wheelbarrow (Junk), Pitcher Pump (Rare)                      |
| Forest Lake (woodsmen, hunters, old battles) | Axe Head, Rabbit Trap (Common); Hunting Knife (Uncommon); Viking Axe Head, Medieval Spearhead (Rare); WW2 Steel Helmet (Epic); Medieval Sword (Legendary); class 2: Cast Iron Dutch Oven (Common), Chainmail Shirt (Epic)                                                |
| City River (streets and crime)               | Old Handcuffs (Uncommon); Tin Toy Car (Rare); Old Revolver (Epic); Cavalry Sabre (Legendary); class 2: Parking Meter (Uncommon), Pedal Car (Rare), Victorian Post Box (Epic); class 3: Cast Iron Radiator (Common), Park Bench Frame (Uncommon)                          |
| Quarry Lake (mining and stonework)           | Stone Chisel, Rock Drill Bit (Common); Pickaxe Head, Rail Spike (Uncommon); Prospector's Pan, Surveyor's Plumb Bob, Magnetite Chunk (Rare); Carbide Mine Lamp (Epic); Roman Mason's Hammer (Legendary); class 2: Sledgehammer (Common); class 3: Steam Rock Drill (Epic) |

Weights, classes, and prices are in PRD 10.1. Prices follow the existing rule (tier price times the class multiplier), and museum points follow the tier.

**Narrowed homes.** The Wrench is at home in City River and Quarry Lake, the Old Dagger in Forest Lake and City River. Every lake still holds a class 1 item of at most 2 kg in every tier (ADR 0017).

**Codegen guard.** `checkClassOnePools` in `packages/game-data/src/validate.ts` fails the build when a lake's own class 1 pool holds fewer than 3, 3, 3, 3, 2, 2 items in Junk to Legendary (`CLASS_ONE_POOL_MINIMUM`). Junk needs three as well; its shared class 1 items already give every lake at least three.

**Class 1 pools, Common / Uncommon / Rare / Epic / Legendary:**

| Lake         | Before            | After             |
| ------------ | ----------------- | ----------------- |
| Village Pond | 1 / 3 / 1 / 1 / 1 | 3 / 3 / 3 / 2 / 2 |
| Forest Lake  | 2 / 2 / 1 / 1 / 1 | 3 / 3 / 3 / 2 / 2 |
| City River   | 4 / 2 / 2 / 1 / 1 | 4 / 3 / 3 / 2 / 2 |
| Quarry Lake  | 1 / 1 / 1 / 1 / 1 | 3 / 3 / 3 / 2 / 2 |

Where the budget allowed, a class 2 or class 3 pool with a single item gained a second one (Village Pond class 2 Rare; Forest Lake and Quarry Lake class 2 Common; City River class 2 Uncommon, Rare, and Epic, class 3 Common and Uncommon). The class 4 pools stay single: there is no code left below the contents, and each class 4 entry costs a comparison and a select in every lookup of its lake.

**Wrench and Old Dagger, share of all rolls:**

| Table                 | Before        | After       |
| --------------------- | ------------- | ----------- |
| Village Pond Shore    | 18.4% / 11.1% | 0 / 0       |
| Village Pond beginner | 21.9% / 19.8% | 0 / 0       |
| Forest Lake Shore     | 8.6% / 10.3%  | 0 / 3.4%    |
| City River Shore      | 3.3% / 6.3%   | 3.3% / 3.5% |
| Quarry Lake Shore     | 11.8% / 7.1%  | 3.9% / 0    |
| Quarry Lake beginner  | 21.9% / 19.8% | 7.3% / 0    |

The most frequent find at Village Pond Shore is now the Tin Coin Box at 7.7%, then the Skeleton Key and the Horseshoe at 6.6% each; the new Common items are 6.1% each and the new Rare items 3.7% each.

## Contract changes

**The hazard check is a closed range.** Items at 62 to 100 lie above the hazards, so `code >= 58` no longer identifies a hazard. `FheLookup.inCodeRange(code, 58, 61)` computes `FHE.and(FHE.ge(code, 58), FHE.le(code, 61))` in `CastLogic` and in `ShopLogic._catchShare`; `RevealLogic._castConsistent` checks the same range in plaintext. This adds two encrypted operations per check, the same for every value, so constant work holds (CLAUDE.md section 7, rule 3). No grant changed.

**The outcome word is unchanged.** Its 8 bit code field holds codes up to 255.

**The museum item mask is `uint128`.** `Museum.itemMask` set bit `c` for code `c` in a `uint64`; code 100 needs `uint128`. The struct still fits one storage slot (128 + 32 + 32 + 64 bits), and `Catalog.tierItemMask` returns `uint128`. Codegen fails when a lakebed code reaches 128.

**Larger tables.** The zone tables have 54, 38, 56, and 57 entries for lakes 1 to 4 (41, 28, 47, and 42 before), the beginner tables 18, 17, 18, and 17 (12, 11, 14, and 9). The rarest entry still holds 11 slots, and the beginner tables still make 41.9% of their rolls Rare or better or a container. The largest lookup test in `test/libraries/fhe-lookup.test.ts` now uses table (4, 2) with 57 entries and a bound of 6.5 million HCU (6 million on the 47 entries of table (3, 2) before).

**Measured (HCU.md and GAS.md, regenerated by `test:budget`):**

| Function                          | HCU before     | HCU after      | Gas before     | Gas after                      |
| --------------------------------- | -------------- | -------------- | -------------- | ------------------------------ |
| `cast`, touched cell              | 6.82 M (34.1%) | 8.33 M (41.7%) | 7.9 to 8.5 M   | 9.6 to 10.4 M (62% of the cap) |
| `cast`, first at a cell           | 6.84 M         | 8.35 M (41.8%) | 8.9 M          | 10.4 M                         |
| `cast`, beginner                  | 3.28 M (16.4%) | 4.02 M (20.1%) | 4.2 to 4.4 M   | 5.0 to 5.3 M                   |
| `sellItems`, 8 opened records     | 8.60 M (43.0%) | 9.26 M (46.3%) | 10.0 to 10.2 M | 10.9 to 11.1 M                 |
| `sellItems`, 8 records not opened | 2.36 M         | 3.02 M         | 3.4 M          | 4.3 M                          |
| `sellItems`, one record           | 1.23 M         | 1.32 M         | 1.3 to 1.5 M   | 1.5 to 1.6 M                   |

The cast depth is unchanged at 1.15 million (23.0%). Every function stays within its budget rule (PRD 12.7); `sellItems` keeps its batch cap of 8. Deploying a season costs 96.9 million gas (78.9 before), of which 75.4 million are the 16 `initLakeZone` transactions. A full progression costs about 3.95 billion gas (3.27 before).

## Economy

The new items keep the tier weights and the prices per tier, so the expected coins per cast barely move (PRD 9.3: Forest Lake Deep with the pickup 244.4, Quarry Lake Deep with the crane at level 1 558.8; the beginner tables stay at 105 coins). The simulators, 500 players, seed 20261111, 10th percentile / median / 90th percentile:

| Milestone   | Reference before         | Reference after          | TypeScript after         |
| ----------- | ------------------------ | ------------------------ | ------------------------ |
| Pickup      | 30 / 47 / 65 min         | 33 / 49 / 67 min         | 31 / 45 / 65 min         |
| Heavy truck | 1 h 22 / 1 h 44 / 2 h 09 | 1 h 20 / 1 h 46 / 2 h 13 | 1 h 19 / 1 h 42 / 2 h 14 |
| Crane truck | 2 h 15 / 2 h 47 / 3 h 20 | 2 h 21 / 2 h 54 / 3 h 29 | 2 h 20 / 2 h 52 / 3 h 27 |
| Final level | 2 h 58 / 3 h 39 / 4 h 18 | 3 h 08 / 3 h 43 / 4 h 24 | 3 h 04 / 3 h 44 / 4 h 23 |

The final median moves by 4 minutes, within the 5% the simulators must agree on. The median reference run makes 356 casts, opens 55 containers, and drives 25 round trips (361, 58, and 24 before). The demo bot's pickup now earns most at Forest Lake from its first winch magnet (Cast Iron Dutch Oven and Chainmail Shirt are new class 2 finds there). The museum's complete collection grows from 85 to 124 entries and from 3,312 to 4,678 points; the Legendary set now needs 8 items.

## Client

The client reads names, tiers, and weights from `@deeppull/game-data`, so the new items work everywhere at once. Their models and icons do not exist yet, and no placeholder ships (CLAUDE.md section 10):

- `apps/web/src/assets/awaiting-art.ts` lists codes 62 to 100 in `AWAITING_ART_CODES`. The asset tests exempt those codes from "every catalog code has art" and fail if one of them gains art without leaving the list.
- `tools/asset-pipeline` lists their model slots in `NOT_YET_PRODUCED`.
- Until the art ships, a catch shows the name and no model on the magnet, the museum case place stays empty, and the journal, inventory, and sale lists show the fallback chest icon.

The museum hall is 6 bays long (24 m, 5 bays before) so its 16 wall cases of 8 places hold 124 entries.

## Consequences

- The contract changed: the local development season must be redeployed (`pnpm dev:local`), and every new season uses the new tables.
- 39 items need models and icons (batch C order, `docs/style-guide-3d.md`); remove each code from `AWAITING_ART_CODES` and from `NOT_YET_PRODUCED` when its art ships.
- Later lakebed items can take codes from 125 up (the 8 bit code field reaches 255). Codegen refuses a lakebed code of 128 or more until the museum item mask grows past 128 bits.
