# 0017: A rewarding early game: richer odds, heavy things deeper, beginner luck

- Status: accepted
- Date: 2026-12-07
- Note: the 4.5 hour aim for the full run is superseded by ADR 0020, which accepts a median of 3 h 39 with the prices of this ADR.

## Context

After ADR 0016 the first hour felt thin. At Village Pond Shore a starting player met Empty one cast in five, a stuck object one cast in four, and a Rare or better item about one cast in sixteen; a cast was worth about 10 coins and most finds were Junk worth 2. The developer asked for an early game that rewards from the first cast, without making the season shorter: a Rare or better item about one cast in five at Shore, a Legendary one in about ninety, heavy objects mostly in the Mid and Deep zones, a short run of beginner luck, larger sale values, prices that keep the full run near 4.5 hours, and missions that pay a small but real reward early.

## Decision

**Odds** (`packages/game-data/src/odds.ts`, PRD 8.5).

| Zone  | Empty | Item | Container | Hazard | Tiers, Junk to Legendary |
| ----- | ----- | ---- | --------- | ------ | ------------------------ |
| Shore | 32    | 184  | 28        | 12     | 50, 75, 60, 45, 22, 4    |
| Mid   | 30    | 174  | 38        | 14     | 36, 66, 62, 56, 28, 8    |
| Deep  | 26    | 162  | 52        | 16     | 24, 56, 62, 64, 36, 14   |

At Shore a cast meets a Rare or better item 19.9% of the time (184/256 x 71/256) and a Legendary one 1.1% of the time.

**Heavy things lie deeper.** The class weights are per lake and zone (`LAKE_ZONE_CLASS_WEIGHTS`, classes 1/2/3/4):

| Lake         | Shore        | Mid          | Deep         |
| ------------ | ------------ | ------------ | ------------ |
| Village Pond | 224/28/4/0   | 192/48/16/0  | 152/72/32/0  |
| Forest Lake  | 208/48/0/0   | 144/112/0/0  | 96/160/0/0   |
| City River   | 160/56/28/12 | 40/104/72/40 | 16/80/96/64  |
| Quarry Lake  | 144/48/40/24 | 16/48/104/88 | 8/32/104/112 |

Inside one pool (the items of one class and tier at a lake, or the containers of one class), an object that the level 1 magnet of its class lifts weighs `ZONE_LIGHT_FAVOUR` = 4 at Shore against 1 for a heavier one; Mid and Deep split evenly, and hazards always do. The weights are exact fractions, so the tables stay deterministic: 65,536 slots, largest remainder, at least one slot per entry, the entry order of PRD 8.5. The rarest entry now holds 11 slots; tables have 41, 28, 47, and 42 entries for lakes 1 to 4.

**Catalog** (no new item, no new code). Home lakes widened so that every lake holds a class 1 item of at most 2 kg in every tier: Skeleton Key adds City River, Horseshoe adds City River, Iron Lantern adds Quarry Lake (a miner's lantern), Old Dagger and Knight Gauntlet are at home in every lake, and the Tin Coin Box is at home in every lake. The Meteorite Fragment is a smaller piece: 1.8 kg instead of 2.5 kg, at home in every lake, so the rope lifts it at level 1. Small Cannonball (3 kg) and Charcoal Iron (3.5 kg) stay as they are: an Almost at rope level 1 that rope level 2 lifts is a reason to upgrade. Codegen fails when some lake's Shore lacks such an item in some tier.

**Beginner luck.** The first `BEGINNER_LUCK_CASTS` = 15 casts of a wallet read the lake's beginner table instead of the cell:

- One beginner table per lake, table slot 3 next to the zones 0 to 2. Category weights Empty 0, Item 224, Container 32, Hazard 0; tier weights 32, 64, 74, 58, 23, 5. It holds the lake's class 1 items of at most the rope level 1 capacity (the global light pool where the lake has none of a tier) and the class 1 containers within it. Never Empty, never a hazard, never stuck. Same apportioning and order; 12, 11, 14, and 9 entries. Codegen fails when a beginner table holds Empty, a hazard, or anything the starting rope cannot lift, or when a beginner weight row does not sum to 256.
- `CastLogic.cast` branches on the public counter `player.casts < Catalog.BEGINNER_LUCK_CASTS`. The beginner path draws one `FHE.randEuint16()`, looks it up with `FheLookup` in `s.leaves[lake][3]`, and runs the usual resolution, settlement, and record. It does not read, generate, or write the cell and draws no coin: the magnet met a lucky drifter, so the result never carries the hooked flag and the player learns nothing about the cell. Each path is constant work for its public state; the beginner path has the same HCU for a catch and a full cargo.
- The record keeps a public `beginnerLuck` flag. `verifyRecord` and the Verification page look the roll up in the beginner table when it is set, and reject a beginner record whose result carries the hooked flag.
- The counter is per wallet: casts sent by any session key count for the wallet, a new session key changes nothing, a wallet registers once, and a session key cannot register as a player. Tests cover each of these.
- `GameTypes.TABLE_COUNT` is 16; deployment initializes the slots 0 to 3 of every lake (`TABLE_SLOTS`).
- The fishing HUD shows one quiet note, "Beginner luck: N casts left", while it lasts.

**Values** (PRD 9.1). Tier base 5, 15, 40, 120, 400, 1,500; class multipliers 1, 2.5, 6, 14, rounded half up to whole coins in codegen (class 2 Junk 12.5 sells for 13, class 2 Common 37.5 for 38); container contents 8, 35, 100, 350, 1,400, 5,500; hazard penalty or bounty 50, 150, 400, 1,000.

**Prices** (PRD 9.2, 9.4, 8.3, 8.18). Main path 250, 600, 900, 4,500, 2,000, 3,200, 3,500, 8,000, 7,000, 8,000, 19,000, 15,000, 22,000 (93,950 coins). The developer's starting point (heavy truck 9,000, large winch 7,500 and 9,000, crane 24,000, electromagnet 19,000 and 27,000) gave a 5 h 11 median in the reference, so the late prices came down until the median was back at 4.5 hours. Optional purchases rose about threefold with the path: cargo 180/420, 1,800/3,600, 6,000/12,000, 15,000/27,000; detector 1,200, 4,500, 18,000; Bomb Disposal Kit 7,500; fuel 3 coins per unit; tow fees 450, 1,350, 3,600; cosmetics three times their old price. Starting coins stay 50.

**Missions** (PRD 8.17). A mission pays its units (20 casts 3, 10 Mid or Deep casts 2, two lakes 2, 3 round trips 3, one purchase 1, one museum find 1) times one unit by the highest vehicle class: 50, 300, 900, 2,000. With the starter car a mission pays 50 to 150 coins. `TownLogic.claimMission` reads `Catalog.missionRewardUnits(missionId) * Catalog.missionRewardUnit(class)`; the client calls `missionReward(missionId, class)`. Museum points and badges count finds, not coins, and are unchanged.

## Pacing

Reference simulation, 500 players, seed 20261111, 10th percentile / median / 90th percentile:

| Milestone                    | After                    | Before (after ADR 0016)  |
| ---------------------------- | ------------------------ | ------------------------ |
| First upgrade (rope level 2) | 3 / 4 / 5 min            | 3 / 5 / 7 min            |
| Cable level 2                | 9 / 16 / 25 min          | 15 / 37 / 54 min         |
| Pickup                       | 31 / 47 / 65 min         | 30 / 56 / 81 min         |
| Heavy truck                  | 1 h 26 / 1 h 52 / 2 h 17 | 1 h 14 / 1 h 54 / 2 h 31 |
| Crane truck                  | 2 h 40 / 3 h 17 / 3 h 59 | 2 h 24 / 3 h 16 / 4 h 09 |
| Final level                  | 3 h 50 / 4 h 35 / 5 h 25 | 3 h 27 / 4 h 34 / 5 h 49 |

The TypeScript simulator gives 4, 15, and 45 min for the first three medians and 3 h 45 / 4 h 41 / 5 h 29 for the final level, within 5% of the reference. Without beginner luck the reference reaches rope level 2 at 5 min, cable level 2 at 18 min, and the pickup at 49 min: the luck is a nudge. Income while fishing starts at about 206 coins per minute (it was 39) and ends at about 1,640. A run makes about 361 casts, 59 container openings, and 25 round trips, and the spread between the 10th and 90th percentile narrowed from 2 h 22 to 1 h 35.

## Consequences

- The first minutes pay: a beginner cast is worth about 105 coins at every lake and the first upgrade comes after about 4 minutes.
- The detector saves less time than before (about 6%, 9%, and 9% for levels 1 to 3) because it costs three times as much; it is still worth buying once the main path is underway.
- A beginner cast is about half a normal cast. Measured on the mock (`HCU.md`, `GAS.md`): 3,278,066 HCU (16.4% of the limit) and 840,032 of depth (16.8%), the same for a catch and a full cargo, and 4.2 to 4.5 million gas (27% of the cap), against 6.82 million HCU, 1.15 million of depth, and 7.9 to 8.7 million gas for a cast on a cell.
- One more table per lake: four more `initLakeZone` transactions at deployment. The 16 tables cost 57.6 million gas and a season 77.1 million in all (72.6 million before). A full progression is 581 transactions and about 3.36 billion gas.
- A live season keeps the economy it was deployed with: these numbers apply to new seasons only (CLAUDE.md section 16).
