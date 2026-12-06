# 0014: Every location open from the start, no lake permits

- Status: accepted
- Date: 2026-12-06

## Context

PRD version 2.0 gated three of the four lakes behind permits sold by the merchant: Forest Lake 450, City River 700, Quarry Lake 2,800 coins (3,950 of the 34,280 coin main path). Village Pond was given at registration. `travel` reverted with `PermitMissing` for a lake without its permit, and the client showed "City River needs its permit (the Merchant sells it)" and "T Needs the lake permit" at the shore.

The game is an open world: the player can walk or drive to any lake, so a locked lake at the end of a road reads as a wall. The developer decided on 2026-12-06: every location is open from the start, and only the equipment (vehicles, magnets, cable, detector, and the other tools) is gated.

The tool class masks per lake, the cable reach, travel time, fuel, cooldowns, and cast intervals already decide what a player can do at a lake. A new player with the rope at City River or Quarry Lake can travel there and cast, but most objects there are too heavy for the rope and come back Stuck, so the permit was a second gate in front of a gate that already exists.

## Decision

**Rules.** No lake permits. Every lake is open to every registered player. The on chain public rules stay as they were: the tool class mask per lake (the forest roads take the starter car and pickup only, the crane truck cannot cross to Village Pond), cable reach per zone, the minimum travel time, fuel, cell cooldown, and the minimum cast interval. CLAUDE.md section 7 is unchanged: no encrypted logic changed, so constant work, the ACL matrix, and HCU are the same (`HCU.md` did not change).

**Contract.** `PlayerPublic.lakePermits`, the `PermitMissing` error, the permit check of `travel`, and the permit branch of the purchase flow are removed, and so is the harness setter `grantPermit`. The `IDeepPullGame` interface and the struct returned by `getPlayer` change, so the client bindings were regenerated.

**Data.** The SKU family 4 (lake permits) is retired: `RETIRED_SKU_FAMILIES` in `@deeppull/game-data` keeps the number out of use forever, codegen no longer emits `SKU_FAMILY_PERMIT` or a price for SKUs 1026 to 1028, and `requestPurchase` answers them with `UnknownSku`. `Location.permitPrice` is gone. No item code changed. The merchant now only buys cargo. Its idle line about permits is retired with its voice id (`vo-mer-idle-3`, kept out of use by `RETIRED_VOICE_IDS`), and its place in the idle lines goes to a new line, `vo-mer-idle-5` ("Every lake is open to you. A stronger magnet makes it pay."), not yet recorded.

**Economy.** Dropping the permits without other change shortened the main progression from a median of 4 h 57 min to 4 h 17 min in the reference simulation (TypeScript: 4 h 54 to 4 h 14), well under the "about five hours" target of PRD section 2. The 3,950 coins moved into the vehicle that makes each lake pay, at the same point of the path: pickup 650 to 1,100 (Forest Lake), heavy truck 1,800 to 2,500 (City River), crane truck 4,800 to 7,600 (Quarry Lake). The path still totals 34,280 coins in 13 steps (was 16). Reference: 3 h 47, 4 h 51, 6 h 11 (10th, median, 90th percentile); TypeScript: 3 h 38, 4 h 45, 6 h 08. The detector now saves about 8%, 16%, and 25% at levels 1 to 3. The demo bot's target stages cost the same as before (6,480 to the heavy truck, 18,880 to the crane truck).

**Client.** The map, the shore prompt, the fast travel posts, and the "Fish here" trip no longer know a permit blocker. The progress board ranks by the highest vehicle, the magnet levels, and the casts. Where at least half of the objects within the cable's reach are too heavy for the magnet in hand, the fishing HUD shows one quiet line naming the first tool that lifts most of them (`systems/fishing/lift-hint.ts`). It reads only the published lake tables and the player's public profile, never a cell or a decrypted value, so it tells every player with the same kit the same thing.

## Consequences

- A deployed season can never change its rules (CLAUDE.md section 16). On 2026-12-06 no Sepolia season existed (only the local development deployment, which was redeployed), so this applies to every season from the first one.
- ADR 0011 (travel posts) named permits among the rules a fast travel keeps; the remaining rules (vehicle, fuel, minimum travel time) still hold.
- A new player can reach Quarry Lake on day one. Quarry Lake is shared, so early visitors cast at cells that experienced players also use; with the rope most of what they touch is Stuck, which also marks the cell for its cooldown. The economy simulation runs Quarry Lake without other players, as before.
- The merchant's counter is a sell counter only.
