# 0016: The cable reaches by distance from where the player stands

- Status: accepted
- Date: 2026-12-07

## Context

Under PRD version 2.0 the cable gated zones: level 1 reached Shore (rings 0 and 1), level 2 added Mid (rings 2 and 3), level 3 added Deep (rings 4 and 5). A ring is measured from the nearest edge of the 12 by 12 grid, so the rule did not care where the player stood. Standing on the bank at Village Pond with cable level 1, the player could aim at the far end of the lake (a Shore cell, 30 m away) but not at a Mid cell a few meters out. The developer reported it on 2026-12-07: "aiming at the far end works but the middle does not; the cast should depend on the distance from where I stand, not on the distance from the shoreline", and asked for the most recommended option without further questions.

## Decision

**Rule.** A cast names its anchor: the shore cell (ring 0) the player casts from. The cable reaches every cell whose middle lies within the cable's reach of the anchor's middle, measured in cells as a straight line: `dx * dx + dy * dy <= reach * reach`.

| Cable level | Reach    | At 3 m per cell (every lake)             | Zones reachable by walking the bank |
| ----------- | -------- | ---------------------------------------- | ----------------------------------- |
| 1           | 3 cells  | 9 m                                      | Shore and Mid                       |
| 2           | 5 cells  | 15 m                                     | Shore, Mid, and Deep                |
| 3           | 16 cells | 48 m, the whole lake from any shore cell | Shore, Mid, and Deep                |

Every lake draws its grid at `LAKE_CELL_METERS` (3 m), so the reach is the same in meters at every lake. The far bank needs a walk, a near middle is in reach as soon as the cable is long enough, and cable level 3 reaches every cell from every shore cell.

**Zones** stay as depth bands for the odds only (PRD 5.2 and 8.5). The lake zone tables, the outcome words, and the lookup are unchanged.

**Anchor.** The anchor is public input and the contract only checks that it is a shore cell. The player's position on the bank is not on chain (walking is off chain, PRD 9), so the contract cannot know it. Naming another shore cell gives nothing that walking there would not give: every shore cell is open to every player, and the walk takes seconds. The client always sends the shore cell nearest to the player's real position.

**Contract.**

- `cast(cellIndex, toolClass, anchorCell)` and `useTreasureMap(cellIndex, anchorCell)` take the anchor. The check lives in `libraries/CastReach.sol` and runs before the zone lookup and before the interval check.
- `NotAShoreCell(anchorCell)` and `OutOfReach(anchorCell, cellIndex)` replace `CableTooShort(zone)`.
- The squared reach per level comes from the generated `Catalog.cableReachSquared`; `Catalog.ringOfCell` is generated with it.
- No FHE operation, grant, handle, or event changed. Constant work, the ACL matrix, and the drifter logic of ADR 0015 hold unchanged: the reach depends only on public input and the public cable level.

**Scan.** `scan(centerCell)` keeps no reach rule, as before: the detector is not the cable, and its window may cover cells the cable does not reach yet (PRD 8.9).

**Data.**

- `CABLE_REACH_CELLS = [3, 5, 16]` in `@deeppull/game-data`, with `isShoreCell`, `SHORE_CELLS`, `cellDistanceSquared`, `withinCableReach`, `cableLevelToReach`, `zoneCableLevel`, `reachableZones`, `nearestShoreCell`, and `shoreCellFacing`.
- `Zone.cableLevel` is removed.
- Codegen fails when a reach is not a whole number from 1 to 255, when a level does not reach further than the level below, when a level reaches no cell but its own from some shore cell, or when level 3 misses any cell from any shore cell.
- The tutorial line about the cable says that it reaches a few cells from where the player stands (`vo-tut-first-casts-2`, to be recorded again).

**Client.**

- The fishing rig takes the anchor from the player's real position and holds the aim inside the reach: an aim past it is pulled back along its own heading.
- A thin, faint ring on the water marks the edge of the reach (only the part over the grid, none at level 3).
- While the aim is held at the edge, the HUD says "Out of reach: Cable level N reaches further".
- Cells out of reach are tinted as before, now measured from the anchor.
- The demo bot and the Sepolia smoke test cast from `shoreCellFacing(cell)`, the shore cell nearest to the target.

**Economy.** With the new reach, cable level 1 already reaches Mid and level 2 reaches Deep, so at the old prices (240 and 1,000) the reference median fell from 4 h 39 min to 4 h 12 min (10% faster, outside the 5% band). Cable level 2 now costs 1,000 coins; level 3 stays at 1,000. The main path totals 35,040 coins (+760).

## Alternatives

- **Keep the ring rule and only fix the marker.** The complaint is the rule itself, so this was rejected.
- **Reach measured from the player's position on chain.** The position on the bank is off chain, and putting it on chain would need a transaction per step. Rejected.
- **The same distance rule, but zones still gated by level.** This means two rules for one cable, and the middle stays closed at level 1 even within a few meters. Rejected.
- **Other reach numbers.** A cell of ring r is r cells from the nearest shore cell. With 2 cells at level 1, the outer Mid ring (ring 3) would need level 2, and 6 m is short for a rope throw. With 4 cells at level 1, the rope would already reach Deep (ring 4) and level 2 would add little. 3, 5, and 16 cells give one clear step per level: Mid with the rope, Deep with the winch cable, the whole lake with the crane cable.
- **Other prices at the new reach** (reference median of the final step):

  | Cable level 2 and 3 prices | Final step median | Change    |
  | -------------------------- | ----------------- | --------- |
  | 240 and 1,000              | 4 h 12 min        | -10%      |
  | 1,000 and 240              | 4 h 24 min        | about -5% |
  | 800 and 440                | 4 h 24 min        | about -5% |
  | 1,240 and 0                | 4 h 27 min        | -4.5%     |
  | 1,000 and 1,000 (chosen)   | 4 h 34 min        | -1.8%     |
  | 1,400 and 1,000            | 4 h 41 min        | +0.7%     |

  The chosen prices keep level 3 worth buying and stay closest to the PRD median with a round price.

## Measurements

**HCU** (FHEVM mock, `HCU.md`): unchanged.

| Function         | Total                        | Depth                |
| ---------------- | ---------------------------- | -------------------- |
| `cast`           | 6.93 to 6.95 million (34.8%) | 1.15 million (23.0%) |
| `useTreasureMap` | 0.945 million                | 0.751 million        |

**Gas** (`GAS.md`, the mock's gas moves a little from run to run):

| Function                     | Before                 | After                                      |
| ---------------------------- | ---------------------- | ------------------------------------------ |
| `cast`, first cast at a cell | 8.86 million           | 9.06 million (54.0% of the 16,777,216 cap) |
| `cast`, touched cell         | 8.07 to 8.62 million   | 8.01 to 8.62 million (51.4%)               |
| `useTreasureMap`             | 0.603 to 0.621 million | 0.606 to 0.624 million                     |

| Contract       | Before       | After        |
| -------------- | ------------ | ------------ |
| `CastLogic`    | 10,609 bytes | 10,878 bytes |
| `LakebedLogic` | 6,051 bytes  | 6,436 bytes  |

**Economy** (500 players, baseline policy):

|                              | 10th percentile | Median     | 90th percentile |
| ---------------------------- | --------------- | ---------- | --------------- |
| Reference simulation, before | 3 h 34 min      | 4 h 39 min | 5 h 51 min      |
| Reference simulation, after  | 3 h 27 min      | 4 h 34 min | 5 h 49 min      |
| TypeScript simulator, before | 3 h 34 min      | 4 h 33 min | 5 h 43 min      |
| TypeScript simulator, after  | 3 h 22 min      | 4 h 31 min | 5 h 44 min      |

- The reference median moved 1.8%, within the 5% band.
- Cable level 2 is reached at 37 min instead of 21 min.
- A median run makes about 353 casts (358 before) and 51 container openings (49 before).

## Consequences

**Exploit regression tests:**

- the far bank is out of reach from the near bank at levels 1 and 2;
- a non-shore anchor (an inner cell, the middle, a cell past the grid) is refused;
- a diagonal past the reach is refused;
- the reach is checked before the interval;
- a treasure map follows the same rule.

**Other consequences:**

- The anchor is a public argument of the cast. It tells other players nothing they could not see in the `Cast` event's cell already: it is a shore cell near that cell.
- A deployed season can never change its rules (CLAUDE.md section 16). No Sepolia season existed on 2026-12-07; the local development season was redeployed.
- The tutorial voice line `vo-tut-first-casts-2` still speaks the old text until it is generated again (`docs/runbooks/sfx-elevenlabs.md`).
