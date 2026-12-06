# 0015: No cell cooldown, every cast meets the cell's object or a drifter

- Status: accepted
- Date: 2026-12-06

## Context

Under PRD version 2.0 a lakebed cell held one encrypted roll. A cast resolved exactly that roll; the cell got a new roll only when its object left (Empty, Caught, Hazard). Stuck and Cargo Full kept the roll, so a second cast at the same cell with the same magnet gave the same result. To stop players from hammering one cell, every cast made the cell "murky" for 15 minutes (`CELL_COOLDOWN_SECONDS = 900`, a public check on a public `lastCastAt`, revert `CellCoolingDown`). In play this read as a wall: the HUD said "Murky here for 13 min 53 s: aim at clear water" at the spot the player had just walked to.

The developer decided on 2026-12-06: remove the murky rule, and change the lakebed so that casting at the same spot does not always give the same result.

A plain fresh roll per cast would do that, but it would also throw away what makes the hidden lakebed worth hiding: a stuck object that stays put with its strain bound, detector signals that describe a real cell, treasure maps that plant an Epic or Legendary item, and the shared lakebed of Quarry Lake (PRD 7.3, item 3).

## Decision

**Rule.** A cell keeps its object (the resident, the stored roll) as before. Every cast also draws a drifter: an object passing through, with a fresh roll from the same lake zone table. An encrypted coin decides which one the magnet meets: the resident with chance `RESIDENT_HOOK_WEIGHT / 256` (128 of 256, one half), else the drifter. The cast resolves the roll it met with the unchanged lookup and flags.

- Hooked the resident: the cell behaves as before. Empty, Caught, and Hazard take the object away and the cell holds a new one (the drifter roll of this cast, already drawn); Stuck and Cargo Full leave it in place.
- Met a drifter: whatever happens, the resident stays. A drifter that is caught or goes off leaves with the cast; one that stays on the lakebed slips away with the current.

So the cell's next roll is `select(hooked and removed, drifter, resident)`. The same cell can be cast again as soon as the player's tool interval allows (15, 20, 25, or 35 seconds by class, unchanged).

**Result code.** The stored result code carries the coin: 0 to 6 as before, plus `HOOKED_RESULT_FLAG` (8) when the cast hooked the resident. The flag lives in the same encrypted result handle, so the ACL matrix does not change: the player decrypts it with the result, nobody else can before the season reveal, and `revealRecords` makes it public with the rest of the record. `verifyRecord` strips the flag before it checks the result against the published table (the stored roll is the one the cast used, resident or drifter).

**Contract.** `CastLogic._draw` always draws the drifter roll and the coin (`FHE.randEuint8` compared with the scalar weight), reads the resident (or draws it for a new cell, a public fact as before), and selects the roll to resolve; `_refill` writes the select above. `Cell.lastCastAt`, the `CellCoolingDown` error, and the cooldown check are gone; `cellStatus` returns only `generated`. Constant work holds: every cast draws both rolls and the coin and runs the same operations whatever the coin says (CLAUDE.md section 7, rules 3 and 4). No sentinel, no new grant, no public effect of an encrypted condition. The cell roll is still granted to the contract only.

**What the player knows** stays exact, because the player learns the flag:

- Stuck knowledge comes only from hooked casts. A stuck drifter reads "It drifted off" with its weight bound and says nothing about the cell.
- A detector signal and a treasure map describe the resident. They stay valid through drifter casts and through hooked casts that leave the object (stuck, cargo full); only a hooked cast that clears the cell makes them stale (`clearsCell` in `@deeppull/game-data`). Other players' casts at Quarry Lake still mark them stale, since their flags are private.
- The Second Try and Signal Reader badges count hooked catches only.

**Data.** `CELL_COOLDOWN_SECONDS` is removed from `@deeppull/game-data` and codegen; `RESIDENT_HOOK_WEIGHT`, `HOOKED_RESULT_FLAG`, `decodeCastResult`, `encodeCastResult`, and `clearsCell` are added. The angler's cooldown tip becomes a drift tip ("Same spot, new luck: you hook what lies there or a drifter.", `vo-ang-tip-drift`, not yet recorded); the tutorial line about murky water and the old tip are retired with their voice ids (`RETIRED_VOICE_IDS`).

**Client.** No murky blocker, marker tone, mark, cell label, refusal line, or error text. The marker stays where the last cast went. Results decode the flag; the knowledge layer counts only casts that changed their cell. The demo bot and the Sepolia smoke test cast the same cell again at once.

## Alternatives

- **A fresh roll for every cast, no stored lakebed.** Simplest, but stuck objects, signals, and maps would describe nothing, the shared lake would stop being shared state, and the case for FHE (PRD 7.3, item 3) would weaken. Rejected.
- **A shorter cooldown.** Still a wall, only smaller; and a repeated stuck result would still repeat. Rejected.
- **Re-rolling the resident on every cast.** Same loss as a fresh roll for the knowledge systems. Rejected.

## Measurements

HCU of `cast` (FHEVM mock, `HCU.md`): first cast at a cell 6.66 million to 6.95 million (34.8% of the limit), depth 0.95 million to 1.15 million (23.0%); a cell touched before 6.63 million to 6.93 million (34.6%), depth 0.93 million to 1.15 million. Identical for all seven results and for a drifter. Gas (`GAS.md`, the mock's gas moves a little from run to run): a touched cell 7.6 to 8.2 million before, 8.0 to 8.7 million after (up to 51.6% of the 16,777,216 cap); the first cast at a cell up to about 8.8 million before and 8.9 million after (52.8%). Gas, not HCU, stays the tight budget of a cast. `CastLogic` grew from 10,379 to 10,609 bytes. The gas of a full progression falls from 3.49 to 3.33 ETH at 1 gwei, because a run needs fewer casts.

Economy (500 players, baseline policy): without a cooldown the simulated player fishes the best zone it reaches every time. Reference simulation: final median 4 h 51 min before, 4 h 39 min after (10th and 90th percentiles 3 h 47 and 6 h 11 before, 3 h 34 and 5 h 51 after); TypeScript simulator 4 h 45 to 4 h 33 (3 h 34 and 5 h 43), within 3% of the reference. The drift from the PRD median is 4%, inside the 5% band and still "about five hours" (PRD section 2), so no price or odds changed. Median casts 382 to 358, round trips 23 to 22, fuel about 2,500 to 2,400 coins. The detector still saves about 8%, 18%, and 24% at levels 1 to 3.

## Consequences

- Exploit tests: the interval still stops a fast recast; a known object is caught once and the cell then holds a new one (16 back to back casts at one cell); drifters never move the resident (10 casts); a stuck resident stays through drifter casts.
- At Quarry Lake the Deep zone is no longer rationed by a per cell cooldown. Every player is paced by the tool interval alone, so contention for the 16 Deep cells is about who hooks a known object first. City River stays the private fallback.
- A deployed season can never change its rules (CLAUDE.md section 16). No Sepolia season existed on 2026-12-06; the local development season was redeployed.
- The hooked flag is one more bit of the player's own result. It is public only after the season ends, like the result.
