# 0011: Travel posts and fast travel

- Status: accepted
- Date: 2026-12-06

## Context

The region is about 2 km across, and every trip on chain (`travel`, PRD section 8.3) is also a drive on the road in the 3D world. The developer asked for a quicker way back to places the player already knows. Any shortcut must keep every public rule of the contract (CLAUDE.md section 7 rule 13): the location, the minimum travel time, fuel, permits, and vehicle masks are checked on chain, and the client never sets the location. It must also never show the world with parts missing, and it must not borrow the names, art, or look of any other game.

## Decision

**Posts in the world.** Seven travel posts stand in the region: one in Town, one on the road of each lake, and two on the long roads (`apps/web/src/systems/fast-travel/travel-posts.ts`):

| Post                                               | Where                                                             | Chain location  |
| -------------------------------------------------- | ----------------------------------------------------------------- | --------------- |
| Town square                                        | The corner of the square in front of the start, facing its middle | Town            |
| Village Pond, Forest Lake, City River, Quarry Lake | Beside the lake's road, 52 m before its end                       | The lake        |
| Forest camp                                        | 760 m along the Forest Lake road                                  | None (road hub) |
| Quarry road fuel stop                              | 700 m along the Quarry Lake road                                  | None (road hub) |

The lake posts stand outside each lake's area, so a player reaches them on foot before ever travelling to that lake, and arriving there never puts the player inside an area the chain has not opened. The two hubs halve the longest drives. Tests place every post clear of buildings, lots, scatter, water, channels, the road surface, Town's furniture, and the parked vehicle, on ground flatter than 0.35, with a free arrival spot and a free parking spot. The data lives in the web client, not in `@deeppull/game-data`, because it is world layout like the lake sites and Town's layout: no contract reads it and it decides no outcome.

**The prop.** One original model (`assets-src/asset for game/vegetation-and-props/travel-post/travel-post.py`, manifest id C-208, slot `travel-post`): a concrete footing with a brass survey disc, an oak post, a small gabled roof, and a framed board with a painted map, to ADR 0007. 1,000 triangles. Two thin colliders stand for the post and the board.

**Marking.** Walking up to a post offers "Mark this spot". Marking it shows one short line and adds it to the map and the minimap; a marked post offers "Open the map". The marks are kept in `localStorage` per player scope (chain, season instance, wallet) under `deeppull:travel-posts:v1:`. They are not confidential: they record where the player walked in a public layout and never decide an outcome (CLAUDE.md section 9). Fast travel leads only to marked posts.

**Fast travel.** The map lists the marked posts with "Travel here", and a waypoint on a marked post offers it too. The plan (`fast-travel.ts`) is refused while fishing, swimming, getting in or out, while a chain action or another fast travel runs, during a trip, while the vehicle moves faster than 1 m/s, and once the season is over for a trip. Otherwise:

- **Same chain location, or a road hub**: only the player and the vehicle move. No transaction.
- **Another chain location**: the normal `travel(to, vehicleClass)` transaction of the session key, with the same fuel, permit, and vehicle rules as the Destinations list. The trip is started "here" (the world shows no road trip), the dark screen says "Travelling... N s" until the chain time passes the `arrivalTime` the contract stored, and the player is moved only after the transaction is mined. A failed transaction leaves the player, the vehicle, and the location as they were.

The screen fades to dark before anything moves, and fades back only once the player stands at the post, the vehicle is parked beside it, the destination's lake location (for a lake post) is mounted, and the loader has been quiet for a few frames, so no frame shows the world with parts missing. Input is held and panels close while the screen is dark.

## Consequences

- Fast travel cannot change the chain location or skip travel time: the location changes only through `travel`, and the contract still refuses lake actions before arriving (exploit tests "casting during travel" and "selling or buying on the way home, before arriving in Town" in `packages/contracts/test/core/exploits.test.ts`). The client adds its own regression tests in `apps/web/src/systems/fast-travel/fast-travel.test.ts`: exactly one `travel` transaction per trip, the destination never shown before `arrivalTime`, no move before the transaction is mined, nothing changed by a failed transaction, no transaction for a move, and no second fast travel during a trip.
- An honest driver still waits nothing extra: the chain minimum is 12 s per km (45 s per km when this was decided; ADR 0018), and a fast travel trip waits exactly that, which is shorter than the drive.
- Moving a post is a layout change with its placement tests; marks are keyed by post id, so ids are stable once shipped.
