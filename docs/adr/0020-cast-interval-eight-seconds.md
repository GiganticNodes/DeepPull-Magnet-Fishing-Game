# 0020: An 8 second cast interval for every tool class

- Status: accepted
- Date: 2026-12-08

## Context

The contract refuses a cast until the player's minimum interval for the tool class has passed since the block time of the last cast (`CastTooSoon`, PRD 8.4 check 5). The intervals were 15, 20, 25, and 35 seconds for the rope, the winch, the large winch, and the electromagnet (`MIN_CAST_INTERVAL_SECONDS` in `packages/game-data/src/tools.ts`), and the economy assumed a full cast cycle 5 s longer: 20, 25, 30, and 40 seconds (`CAST_CYCLE_TARGET_SECONDS`).

The client's cast animation takes about 11 s, and at least 10.5 s, on every tool class (at 2 m: throw 0.6 s, flight 0.9, sink 1.4, tighten 0.9, pull 1.6, surface 2.6, show 2.6; `apps/web/src/systems/fishing/rig-stage.ts`, whose tests keep the least cast at 10.5 s or more), and it waits for the transaction and the decryption where they are slower. So with the rope the player could throw again a few seconds before the chain allowed it, and with the larger tools up to 25 s before: the fishing panel showed "Line settling" and a countdown in normal play. The developer decided on 2026-12-08 that the interval is 8 seconds for every class, so the player never feels a delay.

## Decision

**Rule.** `MIN_CAST_INTERVAL_SECONDS` is 8 s for every tool class. The check stays on chain, unchanged in code (CLAUDE.md section 7, rule 13): `CastLogic` reads the value from the generated `Catalog.minCastIntervalSeconds`, so the change is the game data, the codegen, and a new season. No encrypted logic changed: constant work, the ACL matrix, HCU, and the gas per function are the same. The budget tests left `HCU.md` unchanged; in `GAS.md` only the full progression moved, to the new medians of the simulation below (the function rows move a little on every run of the mock).

**Cycle target.** `CAST_CYCLE_TARGET_SECONDS` is 20 s for every class. The old targets were each class's interval plus 5 s; with the interval below the animation, the cycle of a person is the animation plus the chain latency (Sepolia: inclusion in a 12 s slot, then the user decryption through the relayer) plus aiming the next throw, which is the same for every class. 20 s is the old rope target, the one whose interval already sat close to the animation. `test:sepolia` still measures the real cycle (PRD section 21, item 5).

**Why 8 s.**

- A person never waits: the animation takes about 11 s and at least 10.5 s, so the interval ends at least 2.5 s before the next throw is possible. That margin also covers the block of the cast being stamped after the throw starts (up to about a second on the local node, which stamps with the wall clock).
- It still caps a script that calls the contract directly: at most 7.5 casts a minute per player on a chain with short blocks, whatever the tool. On Sepolia any interval up to 12 s means one cast per player per slot, so there the slot is the cap.
- A lower value would give a person nothing and only let scripts cast faster on chains with short blocks, raising the worst case of gas and HCU per block. 8 s keeps a cap that does not depend on the block time.

**Why the same value for every class.** A longer interval for the larger tools would bring "Line settling" back for exactly the players with the most expensive equipment.

## Pace of a script

A script that calls the contract directly (the demo bot waits exactly the interval, `tools/demo-bot/src/policy.ts`) casts:

| Tool class      | Before, local node         | Before, Sepolia (12 s slots) | Now, local node            | Now, Sepolia            |
| --------------- | -------------------------- | ---------------------------- | -------------------------- | ----------------------- |
| 1 Rope          | 4 a minute (240 an hour)   | every 2nd slot, 150 an hour  | 7.5 a minute (450 an hour) | every slot, 300 an hour |
| 2 Winch         | 3 a minute (180 an hour)   | every 2nd slot, 150 an hour  | 7.5 a minute (450 an hour) | every slot, 300 an hour |
| 3 Large winch   | 2.4 a minute (144 an hour) | every 3rd slot, 100 an hour  | 7.5 a minute (450 an hour) | every slot, 300 an hour |
| 4 Electromagnet | 1.7 a minute (103 an hour) | every 3rd slot, 100 an hour  | 7.5 a minute (450 an hour) | every slot, 300 an hour |

A cast after beginner luck uses up to 8.5 million gas on the mock on a cell touched before (`GAS.md`). A script casting every Sepolia slot therefore burns about 2.5 billion gas an hour, 2.5 ETH an hour at a gas price of 1 gwei; before, the rope burned about 1.3 billion and the crane about 0.85 billion. On the local node it is about 3.8 billion gas an hour. The gas is the script's own session key money, so this costs the season nothing, but it is the limit a script runs into. A person casts about every 20 s on any class: about 180 casts an hour.

On Sepolia a scripted player can now cast in every slot instead of every second or third. With all 32 players scripting, every block could carry up to 32 casts. The per block HCU limit on Sepolia is still unmeasured (PRD section 21, item 1); `test:sepolia` reads it.

A bot that casts at the chain minimum and travels at the chain minimum (12 s per km, ADR 0018), and otherwise spends the time of the baseline player, reaches the last purchase at 1 h 34 (median, reference, casting every 8 s), against 3 h 09 with the old intervals and 3 h 39 for a person after this change. A script now progresses about 2.3 times as fast as a person; the leaderboard (lifetime earnings) rewards it accordingly.

## Economy

Re-simulated with 500 players, seed 20261111, the baseline policy, and no price changed (10th percentile / median / 90th percentile):

| Milestone     | Reference before         | Reference after          | TypeScript before        | TypeScript after         |
| ------------- | ------------------------ | ------------------------ | ------------------------ | ------------------------ |
| Rope level 2  | 3 / 4 / 5 min            | 3 / 4 / 5 min            | 3 / 4 / 5 min            | 3 / 4 / 5 min            |
| Cable level 2 | 8 / 15 / 25 min          | 8 / 15 / 25 min          | 8 / 15 / 24 min          | 8 / 15 / 24 min          |
| Pickup        | 30 / 47 / 65 min         | 30 / 47 / 65 min         | 31 / 45 / 67 min         | 31 / 45 / 67 min         |
| Heavy truck   | 1 h 27 / 1 h 51 / 2 h 17 | 1 h 22 / 1 h 44 / 2 h 09 | 1 h 26 / 1 h 51 / 2 h 18 | 1 h 20 / 1 h 44 / 2 h 09 |
| Crane truck   | 2 h 42 / 3 h 17 / 3 h 54 | 2 h 15 / 2 h 47 / 3 h 20 | 2 h 39 / 3 h 19 / 3 h 58 | 2 h 15 / 2 h 46 / 3 h 24 |
| Final level   | 3 h 50 / 4 h 35 / 5 h 27 | 2 h 58 / 3 h 39 / 4 h 18 | 3 h 45 / 4 h 41 / 5 h 29 | 3 h 02 / 3 h 40 / 4 h 23 |

The rope's cycle did not change, so the run to the pickup is the same. From then on the winch, the large winch, and the electromagnet cast 1.25, 1.5, and 2 times as often, and the rest of the run is about a quarter shorter. Fishing income at the end (Quarry Lake, crane level 3) doubles from about 1,640 to about 3,280 coins a minute; net of travel and selling the last stage earns about 770 coins a minute instead of 520. A median run makes 361 casts (was 363), 58 container openings (59), and 24 round trips (25). The TypeScript simulator stays within 5% of the reference.

The final median, 3 h 39, is below the 4.5 hours that ADR 0017 aimed for. The developer decided on 2026-12-08 to keep the 8 s interval and the prices as they are, with no rebalance. The accepted full run is the simulated result above: 2 h 58 / 3 h 39 / 4 h 18 in the reference (3 h 02 / 3 h 40 / 4 h 23 in TypeScript), and it replaces the 4.5 hour aim of ADR 0017.

**Why no rebalance.** A person's pace is set by the cast animation, not by the interval: about 10.6 s at 2 m (the phases listed under Context), plus the chain latency on Sepolia (inclusion in a 12 s slot, then the user decryption through the relayer). With an interval of 4 s a person would cast just as often. The interval binds only a client that skips the animation and calls the contract directly, and the 8 s on chain check is what stops that client from casting faster (see "Pace of a script"). Slowing every person down to bring the run back to 4.5 hours would punish fair play to offset a pace that only the animation sets.

Options considered, each checked with the reference simulation:

1. Keep it (taken): a shorter main path, and the optional upgrades and cosmetics come sooner.
2. Raise the prices of steps 5 to 13 by a third (Class 2 magnet levels 2,700 and 4,300, cable level 3 4,700, heavy truck 10,700, Class 3 magnet levels 9,300 and 10,700, crane truck 25,300, Class 4 magnet levels 20,000 and 29,300; path 123,250): the final median comes back to 4 h 29, with 458 casts and 641 transactions.
3. Lower the class multipliers of direct items from 2.5, 6, and 14 to 2, 4, and 7: the final median comes back to 4 h 28, with 449 casts and 637 transactions.

Options 2 and 3 both cost about a quarter more casts and gas per run than option 1, because the same play time at the faster pace is more casts. Option 2 touches only nine prices and keeps the sale values of PRD 9.1, the per cast table of 9.3, and the museum as they are; option 3 changes the price of every class 2 to 4 item. Options 2 and 3 were considered and not taken.

## Consequences

- PRD 8.2, 8.9 (detector savings), 9.2, 12.8, the risk table, and section 21 item 5 carry the new numbers. PRD 9.2 takes the accepted full run of this ADR as its target in place of the 4.5 hours of ADR 0017. PRD 8.2 no longer says the rope out-earns a crane per minute: with one pace for every tool, a stronger tool is never slower.
- The Python reference (`tools/economy-sim/reference/economy_sim_reference.py`) uses the 20 s cycle for every class, so the TypeScript baseline parity test still compares like with like.
- The demo bot and the Sepolia smoke test read the interval from `@deeppull/game-data` and need no change. The client reads it for the "Line settling" countdown (`apps/web/src/systems/fishing-flow.ts`).
- A season is immutable: the running Sepolia seasons, if any, keep their intervals. Every new deployment, local or Sepolia, gets 8 s.
