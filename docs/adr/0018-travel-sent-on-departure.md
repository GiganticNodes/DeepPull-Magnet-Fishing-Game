# 0018: Travel is sent on departure, and the chain minimum drops to 12 s per km

- Status: accepted
- Date: 2026-12-07

## Context

The chain's minimum travel time (`TRAVEL_SECONDS_PER_KM`, 45 s per km) starts when the `travel` transaction is mined. A player who drove to a lake by hand in the 3D world sent `travel` only on arrival (the shore's "T Fish here"), so the player waited again at the shore ("Fish in 30 s") after the drive. The developer wants the player to fish at once on arrival, driving fast or slow, on the local chain and on Sepolia (12 s blocks), while a bot still cannot hop between lakes instantly.

The 3D roads are scaled so that each road from the town junction to the landing is exactly the lake's `distanceFromTown`: the meters the player drives are the meters the contract charges. The fastest vehicle is the starter car, 110 km/h (30.6 m/s) on level asphalt (`vehicle-specs.ts`, held by `driving-dynamics.test.ts`); a descent is capped at 1.2 times that.

## Decision

**Send `travel` when the player sets off** (`apps/web/src/systems/departure/`), with the session key and no popup, through the normal transaction state machine. The world keeps everyone where they are (`hereRequest` with the origin `road`); at the chain's arrival the area changes to the destination, a driver stays at the wheel (`syncWorld`) and the vehicle drives on where it is (`placementFor`).

The trigger points come from the road graph (`departure-zones.ts`, `departure-intent.ts`). The region is a star: every road runs from the junction to one lake and ends there.

| Trigger  | When                                                                                                                                                                                                                 | Sends                      |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| D1       | A driver leaves Town onto a lake's road, 10 m past the Town edge (road meter 131 on every road), or joins that road from the fields heading away from Town                                                           | That lake                  |
| D2       | A driver leaves a lake's area, 10 m past its edge                                                                                                                                                                    | Town                       |
| Approach | Outside every area, closing in on a place at 1 m/s or more, on its own road or off road (any road for Town): a driver within 150 m of its area, a walker within run speed x (trip time + 15 s) + 20 m (111 to 191 m) | That place                 |
| Entry    | Anyone entering an area                                                                                                                                                                                              | That place (late fallback) |

Lake to lake is D2 (Town), then D1 past the junction: the same meters, fuel, and chain time as one trip, because the contract adds both distances from Town anyway. A U-turn back into Town or a turn onto another branch moves the destination at the next trigger point; nothing moves in the middle of a road, and the area edges have a band (enter 5 m inside, leave 10 m outside) so a car turning at an edge does not flap. Walkers use the approach and the entry only: a walk out of Town is seldom a trip, and once the chain has the player elsewhere Town is closed on foot.

A send happens (`departure-send.ts`) only when the destination differs from the chain's place, the chain has the player arrived (plus 1 s for the block's timestamp), no chain action of the player is on its way, no map trip, tow, fast travel, or other here trip runs, the player is not fishing, the season runs, and `travel` would pass (vehicle allowed, fuel enough). A failed send is retried after 3, 10, and 20 s, then only when the player heads somewhere else. Map trips, shore trips, counter trips, travel posts, and tows are unchanged.

**`TRAVEL_SECONDS_PER_KM` = 12** (was 45). Trips: Town and Village Pond 9 s, City River 14 s, Forest Lake 18 s, Quarry Lake 30 s; Village Pond to Forest Lake 27 s; Forest Lake to Quarry Lake 48 s. The contract check stays (CLAUDE.md section 7 rule 13); only the constant changes, through codegen.

**`TOW_TIME_FACTOR` = 7** (was 2): a tow takes 84 s per km, about the 90 s it took before, so the tow truck keeps its pace on screen and the tow keeps its time penalty (Quarry Lake 210 s, was 224 s). The factor is a whole number; 7.5 would give 90 exactly.

## Margins

The time from the trigger point to the destination's area at 110 km/h, the car already at full speed at the trigger and nothing counted for braking, getting out, and stepping to the bank (about 4 s more):

| Trip                                                         | Chain | Drive to the area | Local chain (mined at once) | Sepolia, 6 s average wait | Sepolia, full 12 s slot                |
| ------------------------------------------------------------ | ----- | ----------------- | --------------------------- | ------------------------- | -------------------------------------- |
| Town and Village Pond, both ways                             | 9 s   | 20.5 s            | 11.5 s                      | 5.5 s                     | -0.5 s, covered by the 4 s at the bank |
| Town and City River                                          | 14 s  | 33.6 s            | 19.6 s                      | 13.6 s                    | 7.6 s                                  |
| Town and Forest Lake                                         | 18 s  | 43.4 s            | 25.4 s                      | 19.4 s                    | 13.4 s                                 |
| Town and Quarry Lake                                         | 30 s  | 76.1 s            | 46.1 s                      | 40.1 s                    | 34.1 s                                 |
| Village Pond to Town, then the next branch past the junction | 9 s   | 28.7 s            | 19.7 s                      | 13.7 s                    | 7.7 s                                  |

At the 132 km/h descent cap the shortest margin on the local chain is still 7.1 s after 1 s for the block (`departure-intent.test.ts` checks every road both ways and every lake-to-lake pair at that cap). A driver who starts from the Town parking reaches the Town edge at about 80 km/h, which adds a few seconds more.

Measured in the browser on the local chain (agent 142, two sessions with the starter car, keyboard input). Town to Village Pond flat out from the Town parking: the trigger sent `travel` 10.8 s after setting off, at road meter 131 and 86 km/h; the transaction went from `preparing` to `done` in 0.13 s, the world moved to the pond at the chain's arrival, 9.2 s after the send, with the car about 370 m short of the pond, and the car entered the pond's area 22 s after that (the scripted driver lost speed in a curve). Village Pond to Forest Lake at 60 km/h: D2 sent `travel` home at road meter 746, mined in 0.14 s, arrived 8.8 s after the send with the car 600 m out; D1 sent the Forest Lake trip at road meter 131 past the junction, mined in 0.14 s, arrived 17.4 s after the send, and the car entered the lake's area 62 s after the arrival. Both times the area changed with the driver at the wheel and no jolt, the bank's prompt read "T Fish" with no countdown, and T started fishing at once.

## Consequences

- An honest player never waits for the chain after a drive or a walk, fast or slow; the fish prompt's countdown (bug 132) remains only as the fallback for late triggers (off road, a U-turn, a slow block), and a T press during it starts fishing by itself at the arrival.
- A bot that travels at the chain minimum gains more than before. The reference simulation with travel at 12 s per km instead of the 72 s per km drive reaches the last purchase at 3 h 39 min (median), against 4 h 35 for the baseline player; at the old 45 s per km such a bot reached it at 4 h 08. The baseline medians do not change, because both simulators model travel at the 72 s per km drive.
- A driver who leaves Town onto a road only to look around starts a trip (and pays its fuel); coming back starts the trip home after the first one arrives. While a road trip runs (9 to 30 s), the Town counters and the map's trips wait for its arrival, as for any trip; the map itself still opens (bug 162: a map hidden on the road made M look broken while driving).
- After a profile read, a trip can no longer be told from a sighting alone (the shortest trip, 9 s, is shorter than the 20 s a read may lag), so the world confirms a trip's start from the player's events, which it already did after a reload.
