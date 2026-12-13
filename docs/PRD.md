# Deep Pull: Product Requirements Document

| Field | Value |
|---|---|
| Product | Deep Pull (working title): confidential 3D magnet fishing |
| Version | 2.0 |
| Date | November 11, 2026 |
| Target | Zama Developer Program Mainnet Season 5: Confidential Gaming |
| Submission deadline | December 14, 2026, 23:59 AOE |
| Network | Ethereum Sepolia with the Zama Protocol (FHEVM v0.13 on testnet at time of writing) |
| Platform | Web browser (desktop first, mobile supported) |
| Scale | 3 to 8 concurrent players per season instance, 32 registered players maximum |
| Repository | pnpm + Turborepo monorepo (see `CLAUDE.md`) |

---

## What changed in version 2.0

Version 1.0 had design defects that leaked confidential state, broke the fairness proof, or left systems without any effect on play. Version 2.0 replaces them. The list below is the reading guide for anyone who knew version 1.0.

| Area | Version 1.0 | Version 2.0 |
|---|---|---|
| Cell refill | `REFILL` sentinel, instant refill, no cooldown | Eager refill with a second random roll; every cast meets the cell's object or a drifter, and a cell takes the next cast at once (ADR 0015) |
| Lookup | Three select chains, about 30 entries assumed | One packed `euint64` output, balanced select tree, 17 to 57 entries measured from the catalog |
| Cast result | Stuck gave no information | Stuck returns a strain level (Almost, Heavy, Immovable) |
| Selling | Record batches, cargo reset per call | Encrypted running cargo value per vehicle, one constant cost sale of the whole hold, cargo epochs; chosen records can be sold on their own, and the hold always equals its unsold records (ADR 0019) |
| Verification | Revealed cells (overwritten on refill) | Every cast record stores the roll it used; records are revealed and can be checked on chain |
| Trust | Travel, fuel, crane pads, town selling enforced by the client | Public on chain location, travel time lock, fuel, and per lake tool masks |
| Lakes | Four private instances, unliftable items could spawn | Three private lakes and one shared lake (Quarry); no lake spawns an item its allowed tools cannot lift |
| Wallet UX | One wallet popup per transaction | Session key authorized at registration |
| Detector | Daily limit, level 1 equal to a cast, level 3 dominant | Recharging charges; every level tells nothing, metal, and valuable apart; levels differ in window, charges, and recharge time |
| Treasure map | Record based, sellable, undefined storage | Encrypted map counter, private lakes only, not sellable |
| Seasons | One contract, owner starts seasons | One immutable contract instance per season, 32 player cap |
| Endgame | None after the last purchase | Museum registry with public, KMS proven finds and first discovery plaques |
| Judges | Unspecified | Finished showcase season, judge links to pre-progressed wallets |
| Economy | 45,840 coins main path | 35,040 coins main path, re-simulated with the new rules (median 4 h 34 min); every location open, equipment is the only gate (ADR 0014); the cable reaches by distance from where the player stands (ADR 0016) |

---

## Table of contents

1. Product overview
2. Competition requirements and judging alignment
3. Players and scale
4. Design pillars
5. World
6. Core gameplay loop
7. Confidentiality design
8. Game systems
9. Economy and balancing
10. Item catalog
11. Container contents
12. Smart contract architecture
13. Client architecture
14. Screens and UX
15. 3D assets
16. Audio
17. Milestones
18. Submission deliverables
19. Non functional requirements
20. Risks and mitigations
21. Validation items
22. Glossary

---

## 1. Product overview

Deep Pull is a browser based, low poly 3D open world game about magnet fishing. Players drive around a small region with four lakes, throw magnets into the water, and pull up whatever iron or steel is hiding on the lakebed: junk, antiques, sunken vehicles, safes, and treasure chests. They sell their finds in town and reinvest the coins into bigger equipment: from a hand thrown magnet on a rope, to a pickup truck with a winch, to a heavy truck with a hydraulic winch, and finally a crane truck with an electromagnet that can lift a sunken car.

The lakebed is confidential. Every cell's contents, every catch, every container roll, and every coin balance is encrypted with fully homomorphic encryption (FHE) on the Zama Protocol. Nobody can read the lakebed: not other players, not chain observers, not the deployer, and not the player who is fishing it. Players only ever learn what their own actions earn them: the result of a cast, a strain reading on a stuck line, a private detector signal. In the shared Quarry Lake those private pieces of knowledge become an advantage over other players, which is only possible because the state underneath stays encrypted.

On a transparent chain this game cannot exist: a player would read the storage and cast only where the treasure is, simulate transactions and discard bad outcomes, and track every competitor's balance.

### 1.1 Goals

1. Win the Zama Season 5 Confidential Gaming bounty by delivering a game whose fun depends on encrypted state.
2. Deliver a complete, polished, production grade web game with a main progression of about five hours and a museum collection endgame that lasts the whole season.
3. Demonstrate FHE patterns clearly: encrypted randomness, encrypted table lookup, encrypted comparisons, encrypted balances, user decryption, selective public disclosure with KMS proofs, and a verifiable end of season reveal.

### 1.2 Non goals

- Real money value. Coins exist only inside the game and cannot be transferred.
- Trading or transferring items or coins between players.
- Real time position sync between players. Presence is derived only from public chain events (section 13.6).
- Mainnet deployment during the competition window.

---

## 2. Competition requirements and judging alignment

### 2.1 Required deliverables (from the Season 5 announcement)

| Requirement | How Deep Pull satisfies it |
|---|---|
| A game that only works because its state stays encrypted | Encrypted lakebed, catches, container rolls, balances, detector signals (section 7) |
| Built on the Zama Protocol, deployed to Sepolia | All confidential state is FHEVM encrypted types; season instances deployed and verified on Sepolia |
| Smart contract and frontend | `packages/contracts` and `apps/web` in a public monorepo |
| A working end to end game where a full round can be played and verified | Live season instance for play; finished showcase season with the reveal completed; museum registry proofs available at any time (sections 8.13, 8.14, 18.3) |
| Clear documentation | README, this PRD, ADRs, inline NatSpec, `HCU.md`, `GAS.md` |
| 3 minute pitch video with a real person, no AI video or voice | Recorded by the developer (section 18.1) |
| An X post introducing the project | Section 18.2 |

### 2.2 Judging criteria mapping

| Criterion | What we deliver |
|---|---|
| Gameplay and UX | Cast and pull loop with real decisions (which cell, which tool, when to return), visible equipment progression, no wallet popup during play, animation that covers transaction latency |
| Confidentiality design | A documented list of what stays encrypted, who can decrypt it, and why the game breaks without it; private knowledge that matters against other players in the shared lake (section 7) |
| Fairness | Onchain FHE randomness for every chance event, published odds, constant work per cast, no admin powers over outcomes, every cast verifiable on chain after the season |
| Functionality | A full round (register, travel, cast, catch, open, sell, upgrade, register a find at the museum) playable end to end on Sepolia |
| Demo quality | A scripted 3 minute pitch showing the crane lifting a sunken car, the encrypted state behind it, and an on chain verification |
| Code quality | Monorepo, generated tables, ACL matrix, tests with ACL, HCU, and gas checks, linting, documentation |

---

## 3. Players and scale

- **Concurrent players**: 3 to 8 per season instance. Registration is capped at 32 addresses per instance so that reveal loops are bounded and judges always find a free slot next to competitors and demo wallets. No backend server, no indexer service, no database. The chain and the Zama relayer are the only backends.
- **Personas**:
  - *The competitor*: a Zama community member who plays to top the season leaderboards.
  - *The judge*: evaluates the game in minutes. Uses a judge link to a pre-progressed wallet and the finished showcase season (section 18.3).
  - *The casual explorer*: enjoys driving, the scenery, the museum, and the journals.
- **Session length**: 10 to 40 minutes. The main progression takes about 5 hours (median); the museum collection and cosmetics extend play across the 30 day season.

---

## 4. Design pillars

1. **Every pull is a surprise.** Nobody can know what is under the water, so every cast has real tension.
2. **What you learn is yours alone.** Strain readings, detector signals, and treasure maps are private knowledge. Using them well is the skill of the game.
3. **Bigger tools, bigger finds.** Progression is visible: rope, pickup, heavy truck, crane.
4. **Waiting is part of the fun.** Transaction and decryption time is covered by sinking, tugging, and reeling animation, and no wallet popup interrupts play.
5. **Fair and provable.** Odds are public, outcomes are encrypted random, the owner cannot touch them, and every cast can be verified on chain after the season.

---

## 5. World

### 5.1 Region layout

A single low poly region of about 3 km by 3 km with streamed terrain chunks. All roads meet at the town junction, so the road distance between two lakes is the sum of their distances from town.

| Id | Location | Role | Distance from town | Instance | Tool classes allowed | Access |
|---|---|---|---|---|---|---|
| 0 | Town | Merchant, workshop, fuel station, museum, garage, street stall, notice board | 0 | Public | None | Open |
| 1 | Village Pond | Starter lake, mostly light items | 0.8 km | Private per player | 1, 2, 3 | Open |
| 2 | Forest Lake | Camping and antique finds | 1.5 km | Private per player | 1, 2 | Open |
| 3 | City River | Urban junk, safes, sunken vehicles, dock with crane pad | 1.2 km | Private per player | 1, 2, 3, 4 | Open |
| 4 | Quarry Lake | Industrial heavy items, crane pad at the quarry edge | 2.5 km | Shared by all players | 1, 2, 3, 4 | Open |

Every location is open from the start; there are no lake permits (ADR 0014). Progression is gated only by equipment: a lake whose objects need a heavier tool yields little, or nothing liftable, until the player owns that tool. Road rules (enforced on chain by the per lake tool class mask, section 8.3):
- Forest Lake is reached by narrow forest roads: starter car and pickup only.
- Village Pond is reached over an old weight limited bridge: the crane truck cannot cross.
- Crane fishing needs a crane pad, which exists only at the City River dock and the Quarry Lake edge.
- No lake ever spawns an item that its allowed tools cannot lift at magnet level 3 (section 8.5).

### 5.2 Lake grid, zones, and drifters

Each lake is a 12 by 12 grid of cells (144 cells), 3 m per cell at every lake. The cell index is `y * 12 + x`. Zones are depth bands for the odds only, measured as rings from the shoreline: `ring = min(x, y, 11 - x, 11 - y)`.

| Zone | Rings | Cells | Lowest cable level that reaches it from the bank |
|---|---|---|---|
| Shore | 0 to 1 | 80 | 1 |
| Mid | 2 to 3 | 48 | 1 |
| Deep | 4 to 5 | 16 | 2 |

- **Cable reach** (ADR 0016): a cast is anchored to the shore cell (ring 0) the player stands at. The cable reaches every cell whose middle lies within its reach of the anchor's middle, measured as a straight line in cells: 3 cells (9 m) at cable level 1, 5 cells (15 m) at level 2, and the whole lake (16 cells) at level 3. The far bank needs a walk; the zones in the table are reached by walking along the bank.

- **Generation**: a cell is generated lazily on first contact (cast, scan, or map use). When its contents are removed, the same transaction refills it with a fresh encrypted roll.
- **Drifters** (ADR 0015): the object lying in a cell (the resident) stays until a cast takes it away, but the magnet does not always meet it. Every cast also draws a drifter, an object passing through with a fresh roll from the same lake zone table, and an encrypted coin decides which one the magnet meets: the resident half of the time (`RESIDENT_HOOK_WEIGHT = 128` of 256), the drifter otherwise. Casting at the same spot therefore does not always give the same result. There is no cooldown per cell: a cell takes the next cast as soon as the player's interval for the tool has passed (section 8.4).
- **Private lakes**: every player has their own copy of Village Pond, Forest Lake, and City River.
- **Shared lake**: Quarry Lake has a single lakebed for the whole season instance. Cell contents are common to all players (section 8.12).

### 5.3 Living world (client side only)

- Day and night cycle (one in game day equals 24 real minutes): morning fog, day, golden hour, night with street lamps and fireflies.
- Weather: clear, overcast, rain with ripples on lakes. Purely visual.
- Animals: decorative, idle, walk, and flee from vehicles (section 15). Two species differ: the eagle only perches (idle), and the chicken walks and pecks at feed without fleeing (idle, walk, peck).

Day, night, weather, animals, and NPC behavior never depend on confidential state and never influence outcomes. Client code is public, so any coupling would leak lakebed contents.

### 5.4 Town and characters

Every purchase uses the same contract flow (section 8.8). The split between counters is presentation: the player must be in Town on chain, and the client opens the matching counter when the player walks up to the character.

| Character | Place | Function | Lines of dialogue |
|---|---|---|---|
| Merchant | Scrap and antiques shop | Buys cargo | Greeting, 4 idle lines, reactions to each tier sold, first sale tip |
| Mechanic | Workshop and garage | Vehicles, magnet levels, cable, cargo upgrades, metal detector, Bomb Disposal Kit, paint, stickers, magnet skins; vehicle selection | Greeting, 4 idle lines, one line per upgrade family |
| Fuel attendant | Fuel station | Fuel, tow service | Greeting, 3 idle lines, low fuel warning, tow line |
| Curator | Museum | Registers finds, shows the collection, plaques, and both leaderboards | Greeting, 4 idle lines, first discovery line, set completed line |
| Street vendor | Market stall | Hats, vests, boots | Greeting, 3 idle lines |
| Kid | Town square notice board | Daily missions | Greeting, one line per mission, claim line |
| Angler | Village Pond jetty | Tutorial guide, contextual tips (zones, strain, drifters, cargo) | Tutorial script (section 8.19), 6 tips |

All dialogue lives in `packages/game-data` and is shown with subtitles. Characters speak about public facts only.

---

## 6. Core gameplay loop

1. Connect a wallet on Sepolia and register. One wallet transaction registers the player, authorizes a session key, and funds it; one signature grants the decryption permit. The player receives **50 coins**, the starter car, and a **Class 1** rope and magnet. Every lake is open from the start (ADR 0014).
2. In Town, pick a vehicle from the garage and travel to a lake. Travel is an on chain action with a minimum travel time; the drive itself is played in 3D.
3. At the lake, pick a target cell that the cable reaches. Detector signals, known stuck cells, and treasure map cells are shown on the grid from the player's private knowledge. The same cell can be cast again at once.
4. Cast. The contract generates or reads the cell's encrypted contents, draws a drifter, lets an encrypted coin pick which of the two the magnet meets, and resolves one outcome: **Empty**, **Caught**, **Hazard**, **Cargo Full**, or **Stuck** with a strain level.
5. The player decrypts the result, and with it whether the magnet met the cell's own object or a drifter. Caught items go to the cargo hold of the current vehicle. A stuck object of the cell stays there; the strain level tells the player how much stronger the tool must be. A stuck drifter slips away.
6. Containers (chests, safes, coin boxes) can be opened in the field. An encrypted random roll decides the contents.
7. Travel back to Town and sell the cargo. The encrypted coin balance increases.
8. Buy magnet levels, vehicles, cable, cargo upgrades, the metal detector, the Bomb Disposal Kit, fuel, and cosmetics.
9. Return to lift items that were too heavy before, or unlock the next lake. At Quarry Lake, compete with other players for the same cells.
10. Register the best finds at the museum: a public, KMS proven disclosure that earns museum points and first discovery plaques.
11. At season end, all scores and all cast records are publicly decryptable, and any cast can be verified on chain.

---

## 7. Confidentiality design

### 7.1 What is encrypted

| Data | Type | Who can decrypt | Why it must be encrypted |
|---|---|---|---|
| Cell roll per lakebed cell | `euint16` | Nobody, ever (only the roll copied into a cast record is revealed after season end) | If readable, players cast only at valuable cells |
| Roll used by a cast (stored in the cast record) | `euint16` | Nobody during the season, public after season end | Proves each result after the fact without revealing live cells |
| Cast result code (with the hooked flag, ADR 0015) | `euint8` | Owning player | The outcome would reveal the cell |
| Cast outcome word: item code, weight, value | `euint64` | Owning player (public if the player registers it at the museum) | Hides what was found and where the good spots are |
| Container content code | `euint16` | Owning player (public if registered) | Prevents peeking before deciding to keep playing |
| Coin balance | `euint64` | Owning player | Balance jumps would reveal what was sold |
| Lifetime earnings (score) | `euint64` | Owning player, public after season end | Keeps standings secret until the reveal |
| Cargo weight and cargo value per vehicle | `euint32`, `euint64` | Owning player | Would leak catch weights and values |
| Treasure map count | `euint8` | Owning player | Whether a container held a map is private |
| Detector signals | `euint8` per scanned cell | Scanning player | The hint is private knowledge, also in the shared lake |
| Purchase success flag | `ebool` | Public after request (two step reveal) | Needed to apply a public upgrade |

### 7.2 What is public

- Published odds tables, prices, item catalog, capacities, and all contract code.
- Registration, session key address, owned vehicles, magnet levels, cable level, cargo upgrade levels, detector level, Bomb Disposal Kit, cosmetics, fuel, location, current vehicle.
- Which lake and cell a player cast at, with which tool, and when.
- That a container open, a sale, a scan, or a map use happened (not what it produced).
- Museum registrations, museum points, first discovery plaques.

### 7.3 Why the game breaks without FHE

1. **Storage reading**: with plaintext cells, a script would scan storage and cast only at Legendary items.
2. **Preview and revert**: with public randomness, a player could simulate the transaction and discard bad outcomes. FHE random values are produced inside the transaction and stay encrypted, and decryption rights are granted only by the committed transaction, so there is nothing to preview.
3. **Persistent hidden state**: a random oracle could hide a single roll, but not a lakebed that persists between casts, keeps a stuck item in place, answers a detector, and is shared by several players. That needs encrypted state that the contract can still compute on.
4. **Balance tracking**: with a public balance, observers could infer each sale's value and therefore each catch.
5. **Leaderboard sniping**: with public scores, competitors could time their play. Earnings are revealed together at season end.

### 7.4 Accepted, documented leaks

| Observable | What it reveals | Why acceptable |
|---|---|---|
| Purchase success flag | The balance was at least the price | Already implied by the upgrade becoming visible |
| Cast location and time | Where a player is fishing | Public by design; in the shared lake it is part of the competition |
| A container open call | The player believes that record is a container | The type and contents stay hidden; opening anything else does nothing |
| A treasure map call | The player believes they hold a map, and the target cell | Maps work only in private lakes; nobody else can fish that cell |
| Returning to a cell after a Stuck result | The player likely found something heavy there | In private lakes nobody else can use it; in the shared lake it is a readable tell, which is intended |
| Museum registration | Item code, weight, and value of that one catch | Voluntary disclosure by the owner; the item has already left the lakebed |
| Mission claims | A public coin amount was added | The amount is public by rule and independent of catches |
| Selling records on their own (`sellItems`, ADR 0019) | Which records the player sold, and when: in practice, that those casts brought something home | Voluntary; type, weight, value, and amount stay hidden; the hooked coin stays hidden, so a sale says nothing about a cell; "Sell all" (`sellCargo`) reveals only that a hold was sold |

### 7.5 Constant work rule

For a given public state (lake, zone, tool class, whether the cell was generated, whether the player owns the Bomb Disposal Kit), every cast performs exactly the same FHE operations regardless of the encrypted outcome, and of whether the magnet met the cell's object or a drifter. Gas and HCU usage therefore never leak the result. The same rule applies to container opening, scanning, map use, and selling: `sellItems` does the same work for a given list of records whatever they hold, depending only on how many there are and on their public `opened` and `bombKit` flags (ADR 0019).

### 7.6 Trust boundaries

On chain and enforced: everything that determines outcomes or income (generation, lookup, comparisons, rolls, balances, prices), and everything that limits pace (location, minimum travel time, fuel, tool class masks, cable reach, minimum interval between casts).

Client only: driving physics, camera, where exactly the vehicle is parked, animations, sound, journals, badges. A modified client gains nothing: it cannot fish faster, fish from town, skip fuel, or use a tool where it is not allowed.

---

## 8. Game systems

### 8.1 Registration, session key, and decryption permit

- `register(sessionKey, sessionExpiry)` is sent once from the player's wallet and is payable. It creates the player profile: coins = 50 (encrypted), starter car, Class 1 magnet level 1, cable level 1, location Town. No lake permit exists: every lake is open (ADR 0014). It authorizes `sessionKey` until `sessionExpiry` (at most 30 days ahead) and forwards the attached Sepolia ETH to it for gas.
- **Session key**: a key pair generated in the browser. It may call every gameplay function on behalf of the player, so play never opens a wallet popup. It can only act inside the game; coins have no value outside it. The wallet can replace or revoke it at any time with `setSession(sessionKey, sessionExpiry)`.
- **Encrypted handles are always granted to the player's wallet address, never to the session key.** Decryption uses one EIP-712 permit signed by the wallet through the Zama SDK (`useGrantPermit`), covering the game contract address.
- Registration reverts when 32 players are registered or when the season has ended.
- Wallet interactions needed to play a whole season: one transaction (register) and one signature (permit). Gas top ups for the session key are optional plain transfers.

### 8.2 Tools and vehicles

| Class | Tool | Vehicle | Level 1 | Level 2 | Level 3 | Cast cycle (target) | Minimum interval on chain |
|---|---|---|---|---|---|---|---|
| 1 | Rope + magnet, thrown by hand | Starter car | 2 kg | 3.5 kg | 5 kg | about 20 s | 8 s |
| 2 | Winch magnet | Pickup + winch | 10 kg | 17 kg | 25 kg | about 20 s | 8 s |
| 3 | Large winch magnet | Heavy truck + hydraulic winch | 45 kg | 70 kg | 100 kg | about 20 s | 8 s |
| 4 | Electromagnet | Crane truck | 400 kg | 900 kg | 1,500 kg | about 20 s | 8 s |

- Buying a vehicle grants its Level 1 magnet and a full tank. Vehicle class k requires owning class k-1.
- **Garage**: every owned vehicle stays owned. The vehicle can be changed only in Town.
- **Tool rule**: the hand rope (Class 1) is always carried and can be used from any vehicle. Winch and crane tools need their vehicle: the tool class must equal the current vehicle class. The tool class must also be allowed at the lake (section 5.1).
- **The rope**: always carried, works from any vehicle, and allowed at every lake. Since ADR 0020 every tool casts at the same pace, so the rope no longer out-earns a stronger tool per minute where light items dominate; a strain reading of Almost tells the player when a stronger tool is needed.
- **Cable**: one global upgrade. It reaches 3 cells (9 m) from the shore cell the player stands at with level 1, 5 cells (15 m) with level 2, and the whole lake with level 3 (section 5.2, ADR 0016).
- Cast cycle times are targets for the full loop (send, confirm, decrypt, animate) and must be validated on Sepolia (section 21). The minimum interval is 8 s for every class (ADR 0020), well below the client's cast animation (at least 10.5 s), so a person never waits on it. It is enforced on chain per player, from the block time of the last cast, so a script calling the contract directly casts at most 7.5 times a minute (five on Sepolia, one per 12 s slot).

### 8.3 Travel, fuel, and towing

Location is public state: `location` (Town or a lake), `vehicleClass`, and `arrivalTime`.

`travel(destination, vehicleClass)`:
1. The player has arrived at the current location (`block.timestamp >= arrivalTime`) and the destination is different.
2. The vehicle is owned. It may be changed only when the current location is Town.
3. If the destination is a lake: `vehicleClass` is allowed there. No permit is needed (ADR 0014).
4. `distance = distanceFromTown[current] + distanceFromTown[destination]`.
5. Fuel is deducted: `distance * fuelPerKm[vehicleClass]`. The call reverts if the tank does not hold enough.
6. `arrivalTime = block.timestamp + distance * 12 s per km` (ADR 0018). Location and vehicle are updated. The shortest trip (Town and Village Pond) still takes 9 seconds, so no trip is instant.

The client sends `travel` when the player sets off (ADR 0018), with the session key and no popup, so the minimum travel time runs during the drive and the player fishes or uses a counter as soon as it gets there, driving fast or slow:

- **Map trips** ("Drive for me", or taking the wheel after the map's departure), shore trips ("T Fish here"), counter trips, and travel posts send it as before.
- **Driving off by hand** sends it at fixed points of the road graph. Every road runs from the town junction to one lake and ends there, so leaving Town onto a lake's road (10 m past the Town edge, or joining that road from the fields away from Town) names that lake, and leaving a lake's area (10 m past its edge) names Town. Lake to lake is a trip to Town, then the branch past the junction: the same meters, fuel, and time as one trip.
- **Walking** sends it when the walker closes in on a place: within run speed times (the trip's minimum time plus 15 s for the block) plus 20 m of its area, so the area is open before the walker reaches it.
- **Late cases**: a driver closing in on a place off road or after a U-turn (150 m), or anyone entering an area, sends it then; the fish prompt then shows "Starting your trip" and counts down to `arrivalTime`.
- One transaction at a time, only once the chain has the player arrived, never when the vehicle is not allowed or the tank is short (the shore says why), and a failed send is retried after 3, 10, and 20 s.

At 110 km/h, the top speed of the fastest vehicle, the drive from the trigger point to the destination's area takes 20.5 s to Village Pond, 33.6 s to City River, 43.4 s to Forest Lake, and 76 s to Quarry Lake (the roads are exactly `distanceFromTown` long), against 9, 14, 18, and 30 s on chain: a margin of 11.5 s or more on the local chain, still 0.5 s short with a full 12 s Sepolia slot on the shortest road, which stopping, getting out, and stepping to the bank (about 4 s) cover. All lake actions require being at that lake and arrived; selling, purchases, and vehicle changes require being in Town and arrived.

| Vehicle | Tank (fuel units) | Fuel per km | Range | Full tank price | Tow fee |
|---|---|---|---|---|---|
| Starter car | None needed | 0 | Unlimited | Free | Never towed |
| Pickup | 200 | 10 | 20 km | 600 | 450 |
| Heavy truck | 600 | 30 | 20 km | 1,800 | 1,350 |
| Crane truck | 1,600 | 80 | 20 km | 4,800 | 3,600 |

- Fuel costs 3 coins per unit, bought at the fuel station through the purchase flow (section 8.8). The UI shows a gauge and a "Fill up" button, never raw units.
- Fuel is public. A full Quarry round trip (5 km) costs 150, 450, or 1,200 coins by vehicle, a few percent of what the trip earns. In the reference simulation a full progression spends about 4,900 coins on fuel.
- **Towing**: if the tank cannot cover the way back to Town, `towToTown()` brings the vehicle home at seven times the minimum travel time (84 s per km, about the 90 s it took before ADR 0018) and charges the tow fee from the encrypted balance (saturating at zero).
- **No dead end**: the starter car needs no fuel and casting costs no coins, so a player with an empty wallet can always fish again.
- **Travel posts** (ADR 0011): seven posts stand in the world (Town square, one on each lake's road, and two road hubs). Walking up to one marks it ("Mark this spot"); marks are kept in the browser per wallet and season, are not confidential, and show on the map and the minimap. "Travel here" on the map moves the player and the vehicle to a marked post behind a dark screen. When the post belongs to another chain location, it sends the normal `travel` transaction above (same fuel and vehicle rules) and waits until `arrivalTime` ("Travelling... N s"); the client never sets the location. It is refused while fishing, swimming, getting in or out, during a pending transaction or a trip, and while the vehicle moves.

### 8.4 Casting and outcome resolution

`cast(cellIndex, toolClass, anchorCell)`. The lake is the player's current location. `anchorCell` is the shore cell the player casts from; the client sends the one nearest to the player's position on the bank.

**Public checks**
1. The caller is a registered player or that player's active session key. The season is running and the game is not paused.
2. The player is at a lake and has arrived.
3. Tool rule of section 8.2: owned magnet, `toolClass == 1` or `toolClass == vehicleClass`, class allowed at the lake.
4. `anchorCell` is a shore cell (ring 0), else `NotAShoreCell`, and the cell lies within the cable's reach of it (section 5.2), else `OutOfReach`. Naming another shore cell gives nothing that walking there would not.
5. The player's minimum interval for that tool class has elapsed. A cell has no wait of its own (ADR 0015).

**Encrypted steps** (the same operations for every outcome, section 7.5)
6. Rolls: the resident is the stored cell roll, or `FHE.randEuint16()` if the cell was never generated (a public fact). The drifter is always a new `FHE.randEuint16()`. The coin is `hooked = FHE.randEuint8() < RESIDENT_HOOK_WEIGHT`, and the cast resolves `roll = select(hooked, resident, drifter)`.
7. Lookup: map the roll to one packed outcome word through the lake zone table (section 12.4), then unpack `code`, `grams`, `value`.
8. Flags: `isEmpty = (code == 0)`, `isHazard = (code >= 58) and (code <= 61)`, `fits = (grams <= capacity)`, `cargoOk = (cargo + grams <= cargoCapacity)`, `almost = (grams <= 2 * capacity)`, `heavy = (grams <= 8 * capacity)`.
9. `caught = not isEmpty and not isHazard and fits and cargoOk`; `boom = isHazard and fits`; `removed = isEmpty or boom or caught`.
10. Result code. The effects below are for the cell's own object; a drifter never changes the cell (step 11). The stored code adds `HOOKED_RESULT_FLAG = 8` when the magnet met the cell's object, so the player learns which one it was (codes 0 to 6 for a drifter, 8 to 14 for the cell's object):

| Code | Result | Condition | Effect |
|---|---|---|---|
| 0 | Empty | The roll holds nothing | Cell refills |
| 1 | Caught | Not a hazard, fits, cargo has room | Cargo weight and cargo value increase; cell refills |
| 2 | Hazard | Hazard and fits | Penalty or bounty (section 8.11); cell refills |
| 3 | Cargo Full | Not a hazard, fits, cargo would overflow | Nothing; the item stays in the cell |
| 4 | Stuck: Almost | Does not fit, weight at most 2 times the capacity | Nothing; the item stays |
| 5 | Stuck: Heavy | Weight at most 8 times the capacity | Nothing; the item stays |
| 6 | Stuck: Immovable | Heavier than 8 times the capacity | Nothing; the item stays |

A hazard that does not fit is reported as Stuck like any other object; the player cannot tell what it is. A drifter that is caught or goes off leaves with the cast like any catch or hazard; one that would stay on the lakebed slips away with the current.

11. Cell update: `roll = select(hooked and removed, drifter, resident)`. When the cast took the cell's object away, the cell holds the drifter roll of this cast, which is a fresh roll; otherwise it keeps its object. Both random values and the coin are always drawn. The cell is marked generated.
12. Record: a cast record is always appended, so the record count reveals nothing. It stores the roll that was used (readable by nobody until the season reveal), the encrypted result code with the hooked flag, and the encrypted outcome word, which is zero unless the result is Caught or Hazard. ACL follows the matrix in section 12.3.

**Beginner luck** (ADR 0017). While the wallet's public cast counter is below `BEGINNER_LUCK_CASTS` (15), a cast takes a different public path after the checks of steps 1 to 5. It draws one fresh `FHE.randEuint16()` and looks it up in the lake's beginner table (table slot 3, section 8.5), which holds only class 1 items and containers that the rope lifts at level 1: never Empty, never a hazard, never stuck. The cell is not read, not generated, and not written, and no coin is drawn: the magnet meets a lucky drifter, so the result never carries the hooked flag and the player learns nothing about the cell. Steps 7 to 10 and 12 run as usual (cargo, Cargo Full, record, ACL), and the record keeps the public flag `beginnerLuck` so that verification looks the roll up in the right table. The counter belongs to the wallet, counts casts sent by any of its session keys, only grows, and a wallet registers once, so nothing resets it. Which path a cast takes is public; each path is constant work on its own.

**Strain levels are the main source of player knowledge.** With a 5 kg rope, Almost means at most 10 kg (a pickup winch will do), Heavy means at most 40 kg, Immovable means more. The client remembers every stuck cell with its bound, from casts that met the cell's own object only, and marks the cell as liftable when the player returns with enough capacity. A stuck drifter says nothing about the cell.

### 8.5 Lakebed generation

- A cell's contents are fully determined by its encrypted 16 bit roll and the public lake zone table.
- The table for each lake and zone is generated by `@deeppull/game-data` from three authored distributions (denominator 256) combined into one cumulative table (denominator 65,536):
  1. Category by zone (Empty, Item, Container, Hazard).
  2. Class by lake and zone (1 to 4). Heavy things lie deeper (ADR 0017).
  3. Tier by zone (Junk to Legendary).
- Within a (lake, class, tier) combination the probability is split across the items whose home lakes include that lake. At Shore an item that the level 1 magnet of its class lifts weighs 4 against 1 for a heavier one (`ZONE_LIGHT_FAVOUR`, 4, 1, 1 for Shore, Mid, Deep), so a starting rope mostly meets what it can lift; Mid and Deep split evenly. Containers follow the same rule by class; hazards always split evenly. If the lake has no item for that combination, the global pool for (class, tier) is used. Containers and hazards follow the same rule by class. If no hazard of the drawn class exists in the whole catalog (currently Class 3), the hazard slot resolves to Empty. The "Lakes" column in section 10 lists home lakes; through the fallback rule an object can also appear in other lakes.
- **Rounding**: probabilities are converted to slots of 65,536 with the largest remainder method; every entry gets at least one slot. The rarest entry in the current data holds 11 slots.
- **Order inside the roll range**, from 0 upward: Empty, hazards, Junk, Common, and Uncommon items, Rare items, containers, Epic items, Legendary items. This gives three public thresholds per lake zone:
  - `T_metal`: first non empty slot. `roll >= T_metal` means something is there.
  - `T_valuable`: first Rare slot. `roll >= T_valuable` means a Rare or better item or any container.
  - `T_treasure`: first Epic slot. Rolls from `T_treasure` to 65,535 are Epic and Legendary items; treasure maps draw from this range.
- **Table sizes** with the current catalog: 54 entries per zone for Village Pond, 38 for Forest Lake, 56 for City River, 57 for Quarry Lake (including Empty). Before ADR 0022 widened the catch pools they were 41, 28, 47, and 42.
- **Beginner tables** (ADR 0017): one more table per lake, table slot 3 next to the zones 0 to 2, for the first 15 casts of a wallet (section 8.4). Category weights Empty 0, Item 224, Container 32, Hazard 0; tier weights 32, 64, 74, 58, 23, 5 (Junk to Legendary), so every tier from Uncommon up weighs more than at Shore. It holds the lake's class 1 items of at most 2 kg (the rope level 1 capacity), the global light pool where the lake has none of a tier, and class 1 containers within the same limit (the Tin Coin Box). Same apportioning and order; 18, 17, 18, and 17 entries for lakes 1 to 4 (12, 11, 14, and 9 before ADR 0022); 41.9% of its rolls are Rare or better or a container. Codegen fails when a beginner table holds Empty, a hazard, or anything the starting rope cannot lift, and when some lake's Shore has no class 1 item of at most 2 kg in some tier. The contract stores 16 tables (`TABLE_COUNT`).

**Zone category weights (out of 256)**

| Zone | Empty | Item | Container | Hazard |
|---|---|---|---|---|
| Shore | 32 | 184 | 28 | 12 |
| Mid | 30 | 174 | 38 | 14 |
| Deep | 26 | 162 | 52 | 16 |

**Zone tier weights for items (out of 256)**

| Zone | Junk | Common | Uncommon | Rare | Epic | Legendary |
|---|---|---|---|---|---|---|
| Shore | 50 | 75 | 60 | 45 | 22 | 4 |
| Mid | 36 | 66 | 62 | 56 | 28 | 8 |
| Deep | 24 | 56 | 62 | 64 | 36 | 14 |

At Shore a cast meets a Rare or better item about one time in five (184/256 x 71/256 = 19.9%) and a Legendary one about one time in ninety (1.1%).

**Class weights by lake and zone (out of 256, classes 1/2/3/4)**. A class that cannot be used at a lake has weight 0 there, so nothing unliftable ever spawns. Every Shore leans on class 1; the heavy classes lie in Mid and Deep.

| Lake | Shore | Mid | Deep |
|---|---|---|---|
| Village Pond | 224/28/4/0 | 192/48/16/0 | 152/72/32/0 |
| Forest Lake | 208/48/0/0 | 144/112/0/0 | 96/160/0/0 |
| City River | 160/56/28/12 | 40/104/72/40 | 16/80/96/64 |
| Quarry Lake | 144/48/40/24 | 16/48/104/88 | 8/32/104/112 |

Resulting chance that a cell is valuable: 30.9% in Shore, 39.3% in Mid, 48.5% in Deep, in every lake.

### 8.6 Containers

- Nine container types (section 10.3). A container is caught like any item. Its outcome word carries value 0, so it adds weight but no value until it is opened.
- `openContainer(recordId)` can be called anywhere while the record is still in the cargo (same cargo epoch and not sold on its own, section 8.7) and has not been opened:
  1. `isContainer` is computed from the encrypted item code, so opening any other record produces nothing.
  2. The container's tier thresholds (section 11.1) are selected homomorphically from the encrypted container code.
  3. `tierRoll = FHE.randEuint8()` picks the tier; `variant = FHE.randEuint8(4)` picks one of four contents.
  4. `contentCode = 101 + tier * 4 + variant`.
  5. If the content is the Torn Treasure Map (code 116), the encrypted map counter increases by one and no coin value is added. Otherwise the tier's content value is added to the vehicle's encrypted cargo value.
  6. The record keeps the encrypted content code. The player decrypts it and sees the opening animation with the tier light and jingle.
- A record can be opened once. The container type never becomes public: the client does not pass it as a parameter.

### 8.7 Cargo and selling

- Each vehicle has an encrypted cargo weight, an encrypted cargo value, and a public cargo epoch. Catches go into the cargo of the current vehicle.
- What a cast record brought into its hold follows from the record: a catch brought its weight and value, a hazard that went off with the Bomb Disposal Kit brought its bounty and no weight (the record keeps a public `bombKit` flag), opening added the content's value (none for the Torn Treasure Map), and anything else brought nothing. The cargo of a hold is always the sum of what its unsold records of the current epoch brought (ADR 0019).
- `sellCargo(vehicleClass)` ("Sell all") works in Town for any owned vehicle (they all park at the garage). It adds the vehicle's cargo value to the coin balance and to lifetime earnings, sets cargo weight and value to zero, and increases the cargo epoch. The cost is constant: two encrypted additions, whatever the cargo holds.
- `sellItems(vehicleClass, recordIds)` sells chosen records of one hold in Town (ADR 0019): 1 to 8 records (`SELL_ITEMS_BATCH_MAX`), each the player's, in that hold, in its current epoch, and not sold before. What the records brought goes to the coins and lifetime earnings and leaves the hold's weight and value (saturating, rule 12); each record is marked `sold` (public). The weight and value come from the outcome word, the content value from a generated select tree keyed by the content code; one `FHE.sum` adds the batch. The client splits a larger selection into batches and shows them as one action with one progress indicator. After single sales, `sellCargo` sells only what is left.
- Selling is never blocked by a pause, and it closes when the season ends. Lifetime earnings are therefore final at the season end, before `revealScores` runs, and a cargo that is still unsold at that moment does not count. The UI warns about unsold cargo during the last day of a season.
- A cast record remembers the cargo epoch it was caught in. Once the epoch has moved on, or once it was sold on its own, that record is sold and can no longer be opened or sold again.
- Unopened containers sell for nothing, sold whole or on their own. The UI lists them greyed with "Open first" and an open button, and never sells them on their own.

### 8.8 Purchases (two step reveal)

Upgrade levels are public, while coins are encrypted. A public effect cannot depend directly on an encrypted condition, so purchases use the reveal pattern:

1. `requestPurchase(sku, quantity)` in Town: public prerequisite checks, `ok = coins >= price`, `coins = select(ok, coins - price, coins)`, store a pending purchase with the `ok` handle, call `FHE.makePubliclyDecryptable(ok)`.
2. The client decrypts `ok` with the SDK (`useDecryptPublicValues`).
3. `finalizePurchase(player, purchaseId, abiEncodedCleartexts, decryptionProof)`: verifies with `FHE.checkSignatures`, then applies the purchase if `ok` is true. Anyone may submit it; a purchase can be finalized once and from anywhere, also while the game is paused or after the season.

The client checks the decrypted balance before step 1 so failed requests are rare. One pending purchase per player at a time. Fuel uses the same flow with `quantity` in fuel units, limited to the free space in the tank.

### 8.9 Metal detector

The detector turns hidden state into private knowledge. A scan reads a window of cells around a center cell in the current lake and returns one encrypted signal per cell, decryptable only by the scanning player.

| Signal | Meaning |
|---|---|
| 0 | Nothing there |
| 1 | Metal: an ordinary item or a hazard |
| 2 | Valuable: a Rare or better item, or any container |

| Level | Name | Window | Charges held | Recharge | Price |
|---|---|---|---|---|---|
| 1 | Pinpointer | 3 x 3 cells | 2 | One charge per 30 minutes | 1,200 |
| 2 | Coil detector | 5 x 5 cells | 2 | One charge per 30 minutes | 4,500 |
| 3 | Deep seeker | 5 x 5 cells | 3 | One charge per 15 minutes | 18,000 |

- Every detector level returns all three signals. The levels differ in window size, charges, and recharge time.
- `scan(centerCell)`: the player is at the lake and holds a charge. The window is clipped at the grid edge and may include cells the cable cannot reach yet: the detector has no reach rule (ADR 0016).
- Cells that were never generated are generated during the scan and persisted, so a signal always describes the real cell.
- Charges are public and computed from timestamps: `min(maxCharges, stored + elapsed / recharge)`. The recharge clock starts when a charge is taken from a full detector. Buying or upgrading the detector fills them. A returning player always has scans waiting.
- A signal describes the cell's own object at scan time. The client marks it stale once a later own cast took that object away (it met the object, and the result was Empty, Caught, or Hazard), and in Quarry Lake as soon as another player's `Cast` event hits the cell. Own casts that met a drifter, or that left the object (Stuck, Cargo Full), keep it fresh (ADR 0015).
- Per cell cost is two comparisons and two selects, plus one random roll for a new cell, so a 5 x 5 window fits one transaction (section 12.7).
- Reference simulation, detector owned from the first minute and used whenever a charge is ready: the main progression becomes about 6% (level 1), 8% (level 2), and 10% (level 3) faster (December 9, 2026, after ADR 0022; after ADR 0020 it was 3%, 8%, and 8%; after ADR 0017, which tripled the detector prices, it was 6%, 9%, and 9%; after ADR 0016 9%, 14%, and 22%).

### 8.10 Treasure maps

- One of the four Rare container contents is the Torn Treasure Map (code 116). It has no sale value. Opening it increases the player's encrypted map counter.
- `useTreasureMap(cellIndex, anchorCell)` in a **private** lake, on a cell the cable reaches from the shore cell `anchorCell` (the rule of `cast`, section 8.4): the contract computes `hasMap = mapCount > 0`, decreases the counter if true, and replaces the cell's roll with `T_treasure + (FHE.randEuint16() mod span)`, where `span = 65,536 - T_treasure` for that lake zone. If the player has no map, the cell keeps its roll. The call does the same work either way.
- The player then knows an Epic or Legendary item sits in that cell, but not which one or how heavy it is. It stays there until a cast meets it and takes it away; a cast that meets a drifter leaves it in place (ADR 0015). Expected value of such a cell ranges from about 350 coins (Village Pond Shore with the rope) to about 3,500 coins (City River Deep with the crane), so maps are worth saving for the right lake and tool.
- Maps cannot be used in Quarry Lake: the call is public and other players could take the cell.
- The modulo adds a bias below 4% toward the lower rolls of the range; it is documented in the published odds.

### 8.11 Hazards and the Bomb Disposal Kit

Old ordnance lies in every lake. Lifting it sets it off: a small explosion effect and an encrypted, saturating coin penalty (50, 150, 400, or 1,000 coins by hazard class, roughly half a minute of income at the matching stage).

The **Bomb Disposal Kit** (7,500 coins, bought once at the workshop, public) changes the outcome: the hazard is defused, no coins are lost, and the same amount is paid as a bounty into the vehicle's cargo value without adding weight. Kit ownership is public, so the two code paths do not leak anything.

### 8.12 Quarry Lake: the shared lake

- One lakebed per season instance. Every player fishes the same cells; a cell's contents and refill are common.
- What a player learns stays private: their own results, strain readings, and detector signals. Other players only see the public facts: who cast where, with which tool, and when.
- This creates information play that is impossible on a transparent chain: holding back a known heavy item until the crane is bought, reading a rival's repeated returns to one cell, scanning before others disturb the water, deciding whether a signal is still fresh.
- Two casts on the same cell in one block both run: each meets the cell's object or a drifter. If the first takes the object away, the second meets the new one or a drifter. Every player is paced by the tool interval only (ADR 0015).
- Treasure maps are disabled here. Contention for the 16 Deep cells is about who meets a known object first once several crane owners are present; City River is the private fallback.

### 8.13 Museum registry

The museum is the public face of a private game and the season's long goal.

- `exhibit(recordId)`: the owner asks the curator to certify one of their casts. The contract marks that record's outcome word (and content code, if the record was opened) as publicly decryptable. Only removed items carry a non zero outcome, so nothing about any live cell is revealed.
- `finalizeExhibit(player, recordId, abiEncodedCleartexts, decryptionProof)`: anyone may submit the KMS proof. The contract verifies it with `FHE.checkSignatures`, reads the item code (and content code), and updates the public museum state.
- **Collection**: each player has a public collection of the codes they have registered (124 possible entries). A code counts once per player.
- **Points**:

| Entry | Points |
|---|---|
| Direct item or container content, by tier | Junk 1, Common 2, Uncommon 5, Rare 15, Epic 50, Legendary 200 |
| Container | 10 |
| Hazard | 10 |
| First discovery of a code in the season | The entry's points again, and a plaque with the player's address |
| Completing all direct items of a tier | Junk 20, Common 30, Uncommon 50, Rare 100, Epic 200, Legendary 500 |

  A complete collection is worth 4,678 points before first discovery bonuses (3,312 before ADR 0022 added 39 direct items).
- **The choice**: registering is free of coin cost but public. It tells rivals what was found, in which lake, and at which cell. Players decide what to show and when.
- A reveal covers what the record held when it was requested. A container that is exhibited before it is opened registers without its content, and that content cannot be registered from the same record later; the UI asks the player to open a container first. A record can be exhibited once.
- A record without an outcome (an empty cell, a stuck item, a full cargo) can be exhibited, but it registers nothing. A registration with a real item counts as an exhibit for the daily mission, whether the code is new to the collection or not.
- Registration works at any time, also after the item was sold and after the season ended. A pause stops new requests, never the finalization.

### 8.14 Season, reveal, and verification

- **One contract instance per season.** Start and end timestamps and the player cap are constructor arguments and cannot change. The live season runs 30 days.
- The owner can only pause and unpause new gameplay actions. The owner cannot mint coins, read encrypted data, change odds, or change the season. Pausing never blocks `finalizePurchase`, `sellCargo`, `sellItems`, `finalizeExhibit`, or the reveal functions.
- After the season ends, gameplay functions revert and the reveal opens:
  1. `revealScores()`: marks every player's lifetime earnings as publicly decryptable (at most 32 handles). Selling closes with the season, so the earnings are final. A player who never sold has no earnings handle: their final earnings are 0 and need no proof.
  2. `publishScores(abiEncodedCleartexts, decryptionProof)`: anyone submits the decrypted earnings of the players who sold, in registration order; the contract verifies with `FHE.checkSignatures` and stores the final earnings, once.
  3. `revealRecords(player, fromRecord, count)`: marks the roll, result, outcome, and content code of cast records as publicly decryptable, in batches of at most 40 records. Anyone may call it. Records are revealed in order: `fromRecord` is the number of records of that player already revealed.
  4. `verifyRecord(player, recordId, abiEncodedCleartexts, decryptionProof)`: verifies the KMS proof for one revealed record, looks the roll up in the public table in plaintext, and checks that the stored result and outcome are consistent with it and with the capacity snapshot in the record, and that the content code of an opened record is one its container can hold. An item that fits the magnet is consistent as Caught and as Cargo Full, because the cargo weight of that moment is not public. It emits `RecordVerified(player, recordId, consistent)` and stores nothing.
- The **Verification page** decrypts revealed records, recomputes every result from the published tables in the browser, shows roll, table entry, and result side by side, and offers the on chain check for any record.
- **Showcase season**: a 12 hour season instance is run and fully revealed before submission, so the complete reveal and verification flow can be inspected at judging time (section 18.3). It was 48 hours until ADR 0023 (December 13, 2026) shortened it so that a season deployed on December 13 still ends and is revealed before the deadline.

### 8.15 Leaderboards

| Board | Metric | Visibility |
|---|---|---|
| Curator | Museum points | Public and live during the season |
| Tycoon | Lifetime earnings from sales | Encrypted during the season, revealed and proven at season end |
| Progress | Highest vehicle class, magnet levels, casts (ranked in that order, then by earlier registration) | Public and live |

Ties: Tycoon ties are broken by museum points, then by earlier registration. Curator ties are broken by who reached the score first. Mission rewards add to coins only and never count toward Tycoon.

### 8.16 Journal and badges

- **Item journal**: 124 entries (87 items, 9 containers, 4 hazards, 24 container contents). Built in the client from the player's own decrypted records; private. Undiscovered entries show silhouettes. Each entry shows whether it is registered at the museum.
- **Wildlife journal**: 12 species, marked as seen when the player gets close (client side).
- **Badges** (client side, computed from decrypted history and public data):

| Badge | Condition |
|---|---|
| First Pull | First Caught result |
| Junk Collector | 50 Junk items |
| Safe Cracker | Open 10 safes |
| Heavy Lifter | Lift an item of 900 kg or more |
| Crane Operator | Buy the crane truck |
| Lake Explorer | Cast in all four lakes |
| Bomb Squad | Defuse 5 hazards with the Bomb Disposal Kit (hazards lifted at or after the kit purchase was finalized) |
| Legend Hunter | Find any Legendary |
| Second Try | Lift an item that was Stuck before (a Caught at a cell whose previous own cast there was Stuck) |
| Signal Reader | Catch 10 items from cells flagged Valuable (the latest own scan of the cell read Valuable and no own cast hit the cell since) |
| Night Owl | Cast at night (in game time) |
| Rainmaker | Cast during rain |
| Archivist | Complete the item journal |
| Naturalist | Complete the wildlife journal |

### 8.17 Daily missions

Three missions per UTC day, posted on the notice board by the kid. They are verified on chain against public counters only and claimed with `claimMission(day, index)`. Progress counts actions made during that day: the contract snapshots the player's counters at their first action of each day.

| Id | Mission | Public counter |
|---|---|---|
| 0 | Make 20 casts | Casts |
| 1 | Make 10 casts in the Mid or Deep zone | Casts per zone |
| 2 | Cast in two different lakes | Casts per lake |
| 3 | Complete 3 round trips to a lake and back | Trips |
| 4 | Finalize one purchase other than fuel | Purchases |
| 5 | Register one find at the museum | Exhibits |

Day `d` offers missions `d mod 6`, `(d + 2) mod 6`, and `(d + 4) mod 6`, so the two sets alternate. Every mission needs real play: casts are rate limited, trips take travel time, purchases cost coins, exhibits need a real catch. Reward: the mission's units (20 casts 3, 10 Mid or Deep casts 2, two lakes 2, 3 round trips 3, one purchase 1, one museum find 1) times one unit by the player's highest vehicle class at claim time (50, 300, 900, or 2,000 coins), added to the encrypted balance. With the starter car a mission pays 50 to 150 coins (ADR 0017). The reward is not a sale, so it does not count as lifetime earnings.

A mission is claimed on the day it was posted: `claimMission` rejects every other day, because the progress of a day is gone once the snapshot of the next day is taken. A day is `timestamp / 86,400`, so it changes at 00:00 UTC.

### 8.18 Cosmetics

Visual only, bought through the purchase flow, equipped publicly.

| Category | Item | Price | Sold by |
|---|---|---|---|
| Hat | Bucket Hat | 1,500 | Street vendor |
| Hat | Hard Hat | 4,500 | Street vendor |
| Hat | Captain Hat | 15,000 | Street vendor |
| Vest | Fishing Vest | 2,400 | Street vendor |
| Vest | Hi-Vis Vest | 6,000 | Street vendor |
| Boots | Rubber Boots | 1,800 | Street vendor |
| Vehicle paint (per vehicle) | Solid color | 3,000 | Mechanic |
| Vehicle paint (per vehicle) | Metallic | 9,000 | Mechanic |
| Vehicle paint (per vehicle) | Pattern | 24,000 | Mechanic |
| Vehicle sticker | Each of 8 designs: Anchor Ring, Magnet Sparks, Rusty Key, Treasure Chest, Crane Hook, Lake Wave, Cheerful Duck, Gold Star Magnet | 1,500 | Mechanic |
| Magnet skin | Rusty Gold | 12,000 | Mechanic |
| Magnet skin | Neon | 18,000 | Mechanic |
| Magnet skin | Diamond Plate | 30,000 | Mechanic |
| Magnet skin | Golden Magnet | 75,000 | Mechanic |

The world draws what the public equipped word holds, on the player's own models. A paint finish is a texture set made for each vehicle (three finishes on four vehicles). A sticker sits on both sides of its vehicle: on the driver's door and the matching panel opposite (on the crane truck, which has no door, on the cab sides). A magnet skin shows on every magnet the player throws, all four tool classes at every level. Other players' vehicles are not drawn, so their cosmetics are never shown.

### 8.19 Tutorial and onboarding

The tutorial runs on real transactions; it never fakes an outcome.

| Step | What happens |
|---|---|
| 1. Landing | Short pitch, "How the secret lakebed works" panel, connect wallet, season instance selector |
| 2. Funds check | The client checks the wallet's Sepolia ETH, shows the estimated gas for one session, and links two faucets if the balance is too low |
| 3. Register | One transaction: register, authorize the session key, fund it |
| 4. Permit | One signature: decryption permit |
| 5. Drive to the pond | The angler waves from the jetty; first `travel` |
| 6. First casts | The angler explains the grid and zones. The player casts until the first Caught, Empty, and Stuck results have each been explained when they occur |
| 7. Strain | On the first Stuck, the angler explains Almost, Heavy, and Immovable and the stuck marker on the grid |
| 8. Cargo and sale | When the first purchase is affordable, the angler sends the player to the merchant; first `sellCargo` |
| 9. First upgrade | The mechanic sells magnet level 2; the two step purchase is shown as one action |
| 10. Museum | The curator invites the player to register a first find |

Tips can be replayed from the angler. Every step can be skipped.

---

## 9. Economy and balancing

All numbers live in `packages/game-data`. The economy in this document was tuned with the reference simulation `tools/economy-sim/reference/economy_sim_reference.py`: a cell level Monte Carlo run of 500 players that uses the exact tables, the drifter rule, travel, fuel, and cargo rules of this document. The TypeScript simulator in `tools/economy-sim` must reproduce its medians within 5% while reading `packages/game-data`.

### 9.1 Sale prices

**Direct item price = tier base value x class multiplier**

| Tier | Base value |
|---|---|
| Junk | 5 |
| Common | 15 |
| Uncommon | 40 |
| Rare | 120 |
| Epic | 400 |
| Legendary | 1,500 |

| Class | Multiplier |
|---|---|
| 1 | x1 |
| 2 | x2.5 |
| 3 | x6 |
| 4 | x14 |

Codegen rounds the product half up to whole coins (class 2 Junk 12.5 sells for 13, class 2 Common 37.5 for 38); the outcome word carries the rounded value.

**Container content value by tier**: Junk 8, Common 35, Uncommon 100, Rare 350, Epic 1,400, Legendary 5,500. The Torn Treasure Map is the exception: it has no coin value.

### 9.2 Main progression (prices and simulated timing)

The player starts with 50 coins and the starter kit. Every lake is open from the start (ADR 0014): the main path is equipment only. Without a cooldown per cell (ADR 0015) the simulated player always fishes the best zone it reaches; the cable reaches by distance from where the player stands (ADR 0016). ADR 0017 made the early game rewarding: richer odds, heavy things deeper, beginner luck for the first 15 casts, higher sale values, and prices raised to keep the full run near 4.5 hours. ADR 0020 then gave every tool class the same 8 s interval, and the developer kept the prices: the target for the full run is now the accepted result of ADR 0020, a median of 3 h 39 in the reference (10th and 90th percentile 2 h 58 and 4 h 18), in place of the 4.5 hours of ADR 0017. ADR 0022 widened the catch pools without touching weights or prices; the run is now 3 h 43 (3 h 08 and 4 h 24). The path totals 93,950 coins.

| # | Purchase | Price | Median time reached |
|---|---|---|---|
| 1 | Class 1 magnet Level 2 | 250 | 4 min |
| 2 | Class 1 magnet Level 3 | 600 | 9 min |
| 3 | Cable Level 2 | 900 | 15 min |
| 4 | Pickup + Winch (Class 2) | 4,500 | 49 min |
| 5 | Class 2 magnet Level 2 | 2,000 | 1 h 00 min |
| 6 | Class 2 magnet Level 3 | 3,200 | 1 h 13 min |
| 7 | Cable Level 3 | 3,500 | 1 h 24 min |
| 8 | Heavy Truck + Winch (Class 3) | 8,000 | 1 h 46 min |
| 9 | Class 3 magnet Level 2 | 7,000 | 2 h 05 min |
| 10 | Class 3 magnet Level 3 | 8,000 | 2 h 22 min |
| 11 | Crane Truck (Class 4) | 19,000 | 2 h 54 min |
| 12 | Class 4 magnet Level 2 | 15,000 | 3 h 13 min |
| 13 | Class 4 magnet Level 3 | 22,000 | 3 h 43 min |
| | **Total** | **93,950** | |

Simulation results (500 players, seed 20261111, baseline policy, December 9, 2026, after ADR 0022), 10th percentile / median / 90th percentile, the same after ADR 0020 (December 8), and before ADR 0020 (December 7, after ADR 0017):

| Milestone | After ADR 0022 | After ADR 0020 | Before ADR 0020 |
|---|---|---|---|
| First upgrade (rope level 2) | 3 / 4 / 5 min | 3 / 4 / 5 min | 3 / 4 / 5 min |
| Cable level 2 | 8 / 15 / 25 min | 8 / 15 / 25 min | 9 / 16 / 25 min |
| Pickup | 33 / 49 / 67 min | 30 / 47 / 65 min | 31 / 47 / 65 min |
| Heavy truck | 1 h 20 / 1 h 46 / 2 h 13 | 1 h 22 / 1 h 44 / 2 h 09 | 1 h 26 / 1 h 52 / 2 h 17 |
| Crane truck | 2 h 21 / 2 h 54 / 3 h 29 | 2 h 15 / 2 h 47 / 3 h 20 | 2 h 40 / 3 h 17 / 3 h 59 |
| Final level | 3 h 08 / 3 h 43 / 4 h 24 | 2 h 58 / 3 h 39 / 4 h 18 | 3 h 50 / 4 h 35 / 5 h 25 |

- ADR 0020 gave every tool class the rope's 20 s cycle, so the pickup, the heavy truck, and the crane cast 1.25, 1.5, and 2 times as often as before and the run after the pickup is about a quarter shorter. The final median is now below the 4.5 hours ADR 0017 aimed for, and that is accepted (ADR 0020): a person's pace is set by the cast animation and the chain latency, not by the interval, so no price changed and the rebalance options of ADR 0020 were not taken.
- After ADR 0022 the TypeScript simulator gives 4 / 15 / 45 min for the first three milestones and 3 h 04, 3 h 44, and 4 h 23 for the final level (3 h 02, 3 h 40, and 4 h 23 before). Without beginner luck the reference reaches rope level 2 at 5 min, cable level 2 at 18 min, and the pickup at 49 min: the luck is a nudge, not a shortcut. Earlier runs: with the intervals of 15, 20, 25, and 35 s (before ADR 0020) the final median was 4 h 35, with the ring rule for the cable (before ADR 0016) 4 h 39, with the cell cooldown (before ADR 0015) 4 h 51, before ADR 0014 4 h 57.
- Income while fishing grows from about 206 coins per minute (Village Pond, rope level 1) to about 3,280 (Quarry Lake, crane level 3; 1,640 before ADR 0020). Net of travel, selling, and buying it is about 107 coins per minute over the first three purchases and about 760 in the last stage.
- A median run makes 356 casts (15 of them with beginner luck), opens 55 containers, drives 25 round trips, and spends about 5,150 coins on fuel: about 510 transactions in total, all sent by the session key (361 casts, 58 openings, and 24 round trips before ADR 0022).
- Outcomes over a whole run: Caught 69%, Stuck 15%, Empty 10%, Hazard 4%, Cargo Full 2% (Caught 71% and Stuck 12% before ADR 0022).

Simulation assumptions: a cast cycle of 20 seconds for every class (ADR 0020; 20, 25, 30, and 40 seconds by class before it); 20 seconds per container opening; driving at 72 seconds per km plus 30 seconds in Town; 20 seconds per purchase; the player uses the strongest tool allowed at the lake, fishes the best zone it reaches, meets the cell's object half of the time and a drifter otherwise (ADR 0015), returns to stuck cells when the strain bound says the tool is strong enough, casts its first 15 casts with beginner luck, and sells when the cargo is full or the next purchase is affordable. Quarry Lake is simulated without other players. Treasure maps, missions, the museum, and the Bomb Disposal Kit are not modeled; the detector is modeled separately (section 8.9). The TypeScript simulator must add maps, missions, the kit, and Quarry contention before the numbers are locked.

### 9.3 Outcome rates by stage

Per cast, on a fresh cell, before cargo limits. Values are rounded. A drifter is drawn from the same table, so the rates hold for every cast.

| Stage | Lake and zone | Empty | Stuck | Hazard | Caught | Coins per cast |
|---|---|---|---|---|---|---|
| Start, rope level 1 | Village Pond, Shore | 13% | 16% | 2% | 69% | 63.5 |
| Rope level 3 | Village Pond, Mid | 12% | 22% | 4% | 62% | 75.3 |
| Pickup level 3 | Forest Lake, Deep | 10% | 0% | 6% | 84% | 244.4 |
| Pickup level 3 | City River, Deep | 13% | 54% | 2% | 31% | 108.7 |
| Heavy truck level 3 | City River, Deep | 13% | 22% | 2% | 63% | 396.7 |
| Crane level 1 | Quarry Lake, Deep | 13% | 5% | 4% | 78% | 558.8 |
| Crane level 3 | Quarry Lake, Deep | 13% | 0% | 4% | 84% | 1,094.7 |

A beginner cast (the first 15 of a wallet, section 8.4) is never Empty, Stuck, or a hazard and is worth about 105 coins at every lake.

Reading the table: a Stuck result is not a wasted cast. It marks a cell worth returning to, with a weight bound. Forest Lake is the pickup's best lake; City River only pays off once the heavy truck arrives.

### 9.4 Optional purchases

**Cargo capacity** (capacity, and the price of that level in coins)

| Vehicle | Level 1 | Level 2 | Level 3 |
|---|---|---|---|
| Starter car | 15 kg (included) | 22 kg (180) | 30 kg (420) |
| Pickup | 150 kg (included) | 225 kg (1,800) | 300 kg (3,600) |
| Heavy truck | 600 kg (included) | 900 kg (6,000) | 1,200 kg (12,000) |
| Crane truck | 2,000 kg (included) | 3,000 kg (15,000) | 4,000 kg (27,000) |

A Level 1 hold carries roughly 15 to 40 catches depending on the lake and the tool, so cargo upgrades trade coins for fewer trips.

**Metal detector**: Level 1 1,200, Level 2 4,500, Level 3 18,000 (section 8.9).

**Bomb Disposal Kit**: 7,500 (section 8.11).

Totals: cargo 66,000, detector 23,700, kit 7,500: 97,200 coins of optional upgrades. Cosmetics: 322,200 coins. Both rose about threefold with the main path (ADR 0017). At the final stage net income this is about 2.5 hours for the optional upgrades and about 8 hours for every cosmetic, on top of the museum collection.

### 9.5 Fuel, towing, and penalties

- Fuel and tow fees: section 8.3.
- Hazard penalty, or bounty with the Bomb Disposal Kit, by hazard class: Class 1: 50, Class 2: 150, Class 3: 400, Class 4: 1,000.
- Mission rewards: units of the mission times 50, 300, 900, or 2,000 by highest vehicle class (section 8.17).
- Empty, Stuck, and Cargo Full results cost nothing except the cast.

### 9.6 Rules

- Coins are encrypted, non transferable, and only usable inside the game.
- No paid shortcuts, no real money, no token.
- Any change to these numbers requires re-running `tools/economy-sim` and updating this section (see `CLAUDE.md`).

---

## 10. Item catalog

Physics rule: magnets attract only ferromagnetic metals (iron, steel, nickel, cobalt). Gold, silver, copper, brass, aluminium, and stainless steel do not stick. All valuables made of those materials appear only inside containers.

Item codes are stable. Code 0 means Empty. Direct items use two code blocks, 1 to 48 and 62 to 100, each ordered by tier; the second block was added after the hazards (ADR 0022), because codes are never renumbered. Containers are 49 to 57, hazards 58 to 61, and container contents 101 to 124, so `code >= 58 and code <= 61` identifies a hazard. Rare or better is a property of the entry's tier, not a code range; the roll thresholds of section 8.5 do not depend on codes.

"Min tool" is the smallest class and magnet level that can lift the item. "Lakes" are home lakes (section 8.5). Every lake holds a class 1 item of at most 2 kg in every tier, so its Shore and its beginner table always have something the starting rope lifts (ADR 0017). Every lake's own class 1 pool holds at least three items in Common, Uncommon, and Rare and at least two in Epic and Legendary, so the same find does not keep coming up (ADR 0022); codegen fails otherwise.

### 10.1 Direct items (codes 1 to 48 and 62 to 100)

| Code | Item | Class | Weight (kg) | Tier | Lakes | Min tool | Sell price |
|---|---|---|---|---|---|---|---|
| 1 | Bottle Caps | 1 | 0.05 | Junk | All | C1 L1 | 5 |
| 2 | Rusty Nails | 1 | 0.1 | Junk | All | C1 L1 | 5 |
| 3 | Bent Cutlery | 1 | 0.2 | Junk | Village Pond | C1 L1 | 5 |
| 4 | Tangled Wire | 1 | 0.3 | Junk | All | C1 L1 | 5 |
| 5 | Steel Paint Can | 1 | 0.6 | Junk | Village Pond, City River | C1 L1 | 5 |
| 6 | Broken Fence Panel | 2 | 8 | Junk | Village Pond | C2 L1 | 13 |
| 7 | Car Rim | 2 | 10 | Junk | City River | C2 L1 | 13 |
| 8 | Shopping Cart | 2 | 15 | Junk | City River | C2 L2 | 13 |
| 9 | Steel Drum | 3 | 26 | Junk | Quarry Lake | C3 L1 | 30 |
| 10 | Old Fridge | 3 | 40 | Junk | City River | C3 L1 | 30 |
| 11 | Scrap Metal Pile | 4 | 150 | Junk | Quarry Lake | C4 L1 | 70 |
| 12 | Pocket Knife | 1 | 0.15 | Common | Forest Lake | C1 L1 | 15 |
| 13 | Door Hinge | 1 | 0.4 | Common | City River | C1 L1 | 15 |
| 14 | Bike Chain | 1 | 0.5 | Common | City River | C1 L1 | 15 |
| 15 | Padlock | 1 | 0.6 | Common | City River | C1 L1 | 15 |
| 16 | Wrench | 1 | 0.8 | Common | City River, Quarry Lake | C1 L1 | 15 |
| 17 | Steel Jerry Can | 2 | 5.5 | Common | Village Pond | C2 L1 | 38 |
| 18 | Kick Scooter | 2 | 6 | Common | City River | C2 L1 | 38 |
| 19 | Toolbox | 2 | 7 | Common | All | C2 L1 | 38 |
| 20 | Rusty Bicycle | 2 | 15 | Common | City River | C2 L2 | 38 |
| 21 | Outboard Motor | 3 | 30 | Common | City River | C3 L1 | 90 |
| 22 | Rail Segment | 3 | 60 | Common | Quarry Lake | C3 L2 | 90 |
| 23 | Boat Engine Block | 4 | 200 | Common | City River | C4 L1 | 210 |
| 24 | Skeleton Key | 1 | 0.2 | Uncommon | Village Pond, Forest Lake, City River | C1 L1 | 40 |
| 25 | Horseshoe | 1 | 0.6 | Uncommon | Village Pond, City River | C1 L1 | 40 |
| 26 | Iron Lantern | 1 | 1.5 | Uncommon | Forest Lake, Quarry Lake | C1 L1 | 40 |
| 27 | Charcoal Iron | 1 | 3.5 | Uncommon | Village Pond | C1 L2 | 40 |
| 28 | Cast Iron Camp Stove | 2 | 8 | Uncommon | Forest Lake | C2 L1 | 100 |
| 29 | Bear Trap | 2 | 9 | Uncommon | Forest Lake | C2 L1 | 100 |
| 30 | Antique Street Lamp | 2 | 12 | Uncommon | City River | C2 L2 | 100 |
| 31 | Antique Sewing Machine | 3 | 30 | Uncommon | Village Pond | C3 L1 | 240 |
| 32 | Heavy Chain | 3 | 40 | Uncommon | Quarry Lake, City River | C3 L1 | 240 |
| 33 | Mine Engine | 4 | 400 | Uncommon | Quarry Lake | C4 L1 | 560 |
| 34 | Old Dagger | 1 | 0.8 | Rare | Forest Lake, City River | C1 L1 | 120 |
| 35 | Small Cannonball | 1 | 3 | Rare | City River | C1 L2 | 120 |
| 36 | Vintage Road Sign | 2 | 6 | Rare | City River | C2 L1 | 300 |
| 37 | Cast Iron Cauldron | 2 | 10 | Rare | Village Pond | C2 L1 | 300 |
| 38 | Mine Cart | 3 | 80 | Rare | Quarry Lake | C3 L3 | 720 |
| 39 | Sunken Motorbike | 3 | 90 | Rare | City River | C3 L3 | 720 |
| 40 | Ship Anchor | 4 | 300 | Rare | City River | C4 L1 | 1,680 |
| 41 | Knight Gauntlet | 1 | 1.2 | Epic | All | C1 L1 | 400 |
| 42 | Antique Typewriter | 2 | 12 | Epic | City River | C2 L2 | 1,000 |
| 43 | Vintage Cash Register | 3 | 35 | Epic | City River | C3 L1 | 2,400 |
| 44 | Sunken Car | 4 | 900 | Epic | City River | C4 L2 | 5,600 |
| 45 | Meteorite Fragment (iron nickel) | 1 | 1.8 | Legendary | All | C1 L1 | 1,500 |
| 46 | Armor Chestplate | 2 | 14 | Legendary | Forest Lake | C2 L2 | 3,750 |
| 47 | Fort Cannon | 3 | 95 | Legendary | City River | C3 L3 | 9,000 |
| 48 | Steam Tractor | 4 | 1,200 | Legendary | Quarry Lake | C4 L3 | 21,000 |
| 62 | Rusty Wheelbarrow | 2 | 12 | Junk | Village Pond | C2 L2 | 13 |
| 63 | Garden Trowel | 1 | 0.3 | Common | Village Pond | C1 L1 | 15 |
| 64 | Enamel Kettle | 1 | 0.9 | Common | Village Pond | C1 L1 | 15 |
| 65 | Garden Shears | 1 | 0.9 | Common | Village Pond | C1 L1 | 15 |
| 66 | Axe Head | 1 | 1.6 | Common | Forest Lake | C1 L1 | 15 |
| 67 | Rabbit Trap | 1 | 0.6 | Common | Forest Lake | C1 L1 | 15 |
| 68 | Stone Chisel | 1 | 0.5 | Common | Quarry Lake | C1 L1 | 15 |
| 69 | Rock Drill Bit | 1 | 1.5 | Common | Quarry Lake | C1 L1 | 15 |
| 70 | Cast Iron Dutch Oven | 2 | 7 | Common | Forest Lake | C2 L1 | 38 |
| 71 | Sledgehammer | 2 | 6.5 | Common | Quarry Lake | C2 L1 | 38 |
| 72 | Cast Iron Radiator | 3 | 40 | Common | City River | C3 L1 | 90 |
| 73 | Hunting Knife | 1 | 0.3 | Uncommon | Forest Lake | C1 L1 | 40 |
| 74 | Old Handcuffs | 1 | 0.35 | Uncommon | City River | C1 L1 | 40 |
| 75 | Pickaxe Head | 1 | 1.8 | Uncommon | Quarry Lake | C1 L1 | 40 |
| 76 | Rail Spike | 1 | 0.3 | Uncommon | Quarry Lake | C1 L1 | 40 |
| 77 | Parking Meter | 2 | 9 | Uncommon | City River | C2 L1 | 100 |
| 78 | Park Bench Frame | 3 | 40 | Uncommon | City River | C3 L1 | 240 |
| 79 | Lion Door Knocker | 1 | 1.2 | Rare | Village Pond | C1 L1 | 120 |
| 80 | Antique Coffee Grinder | 1 | 1.8 | Rare | Village Pond | C1 L1 | 120 |
| 81 | Wrought Iron Candlestick | 1 | 0.9 | Rare | Village Pond | C1 L1 | 120 |
| 82 | Viking Axe Head | 1 | 0.7 | Rare | Forest Lake | C1 L1 | 120 |
| 83 | Medieval Spearhead | 1 | 0.4 | Rare | Forest Lake | C1 L1 | 120 |
| 84 | Tin Toy Car | 1 | 0.3 | Rare | City River | C1 L1 | 120 |
| 85 | Prospector's Pan | 1 | 0.7 | Rare | Quarry Lake | C1 L1 | 120 |
| 86 | Surveyor's Plumb Bob | 1 | 0.5 | Rare | Quarry Lake | C1 L1 | 120 |
| 87 | Magnetite Chunk | 1 | 1.5 | Rare | Quarry Lake | C1 L1 | 120 |
| 88 | Pitcher Pump | 2 | 9 | Rare | Village Pond | C2 L1 | 300 |
| 89 | Pedal Car | 2 | 9 | Rare | City River | C2 L1 | 300 |
| 90 | Mechanical Coin Bank | 1 | 1.4 | Epic | Village Pond | C1 L1 | 400 |
| 91 | WW2 Steel Helmet | 1 | 1.1 | Epic | Forest Lake | C1 L1 | 400 |
| 92 | Old Revolver | 1 | 1 | Epic | City River | C1 L1 | 400 |
| 93 | Carbide Mine Lamp | 1 | 0.5 | Epic | Quarry Lake | C1 L1 | 400 |
| 94 | Chainmail Shirt | 2 | 10 | Epic | Forest Lake | C2 L1 | 1,000 |
| 95 | Victorian Post Box | 2 | 18 | Epic | City River | C2 L3 | 1,000 |
| 96 | Steam Rock Drill | 3 | 60 | Epic | Quarry Lake | C3 L2 | 2,400 |
| 97 | Flintlock Pistol | 1 | 1.2 | Legendary | Village Pond | C1 L1 | 1,500 |
| 98 | Medieval Sword | 1 | 1.3 | Legendary | Forest Lake | C1 L1 | 1,500 |
| 99 | Cavalry Sabre | 1 | 1.2 | Legendary | City River | C1 L1 | 1,500 |
| 100 | Roman Mason's Hammer | 1 | 1.4 | Legendary | Quarry Lake | C1 L1 | 1,500 |

### 10.2 Hazards (codes 58 to 61)

| Code | Hazard | Class | Weight (kg) | Lakes | Min tool to lift | Penalty or bounty |
|---|---|---|---|---|---|---|
| 58 | Old Grenade | 1 | 0.6 | Forest Lake | C1 L1 | 50 |
| 59 | Mortar Shell | 1 | 4 | Forest Lake, Quarry Lake | C1 L3 | 50 |
| 60 | Rusty Landmine | 2 | 7 | Quarry Lake | C2 L1 | 150 |
| 61 | Aerial Bomb | 4 | 250 | City River | C4 L1 | 1,000 |

### 10.3 Containers (codes 49 to 57)

A container's own value is 0 until opened. "Expected coin value" is the average content value from section 11.1, counting the Torn Treasure Map as 0 coins.

| Code | Container | Class | Weight (kg) | Lakes | Min tool | Expected coin value | Map chance |
|---|---|---|---|---|---|---|---|
| 49 | Tin Coin Box | 1 | 1.2 | All | C1 L1 | 82 | 2.0% |
| 50 | Small Wooden Chest (iron banded) | 1 | 4 | All | C1 L3 | 107 | 2.1% |
| 51 | Wooden Chest (iron banded) | 2 | 12 | Forest Lake, City River | C2 L2 | 169 | 3.1% |
| 52 | Ammo Crate (steel, locked) | 2 | 8 | Forest Lake | C2 L1 | 169 | 3.3% |
| 53 | Small Safe | 2 | 20 | City River | C2 L3 | 259 | 4.3% |
| 54 | Iron Chest | 3 | 45 | Quarry Lake, City River | C3 L1 | 343 | 5.1% |
| 55 | Medium Safe | 3 | 80 | City River | C3 L3 | 427 | 5.9% |
| 56 | Golden Chest (iron frame, gold trim) | 4 | 180 | Quarry Lake | C4 L1 | 736 | 7.2% |
| 57 | Vault Safe | 4 | 700 | City River | C4 L2 | 996 | 7.8% |

---

## 11. Container contents

### 11.1 Tier odds per container (out of 256)

| Container | Junk | Common | Uncommon | Rare | Epic | Legendary |
|---|---|---|---|---|---|---|
| Tin Coin Box | 64 | 112 | 56 | 20 | 4 | 0 |
| Small Wooden Chest | 80 | 96 | 52 | 22 | 5 | 1 |
| Wooden Chest | 60 | 90 | 62 | 32 | 10 | 2 |
| Ammo Crate | 70 | 80 | 60 | 34 | 10 | 2 |
| Small Safe | 40 | 80 | 72 | 44 | 16 | 4 |
| Iron Chest | 30 | 70 | 76 | 52 | 22 | 6 |
| Medium Safe | 20 | 60 | 80 | 60 | 28 | 8 |
| Golden Chest | 10 | 40 | 70 | 74 | 44 | 18 |
| Vault Safe | 0 | 30 | 60 | 80 | 60 | 26 |

### 11.2 Contents (codes 101 to 124)

`contentCode = 101 + tierIndex * 4 + variant`, where tierIndex is 0 (Junk) to 5 (Legendary) and variant is 0 to 3. Each variant of a tier is equally likely.

| Tier (value) | Code 101+4t | +1 | +2 | +3 |
|---|---|---|---|---|
| Junk (5) | 101 Soggy Letter | 102 Broken Glasses | 103 Rubber Duck | 104 Old Sock |
| Common (25) | 105 Copper Coins | 106 Brass Buttons | 107 Old Photograph | 108 Glass Marbles |
| Uncommon (80) | 109 Silver Coins | 110 Brass Pocket Watch | 111 Silver Spoon Set | 112 Pearl Earrings |
| Rare (300) | 113 Gold Coin | 114 Silver Ring | 115 Pearl Necklace | 116 Torn Treasure Map (no coin value, section 8.10) |
| Epic (1,200) | 117 Gold Pocket Watch | 118 Ruby Ring | 119 Small Gold Bar | 120 Jeweled Brooch |
| Legendary (5,000) | 121 Royal Crown | 122 Giant Diamond | 123 Golden Idol | 124 Ancient Gold Mask |

---

## 12. Smart contract architecture

### 12.1 Contracts

| Contract or library | Responsibility |
|---|---|
| `core/DeepPullGame.sol` | One season instance: storage, access control, the external API. Inherits `ZamaEthereumConfig` and `Ownable2Step`. Not upgradeable. Constructor: season start, season end, player cap |
| `logic/CastLogic.sol`, `logic/ContainerLogic.sol`, `logic/ShopLogic.sol`, `logic/MuseumLogic.sol`, `logic/RevealLogic.sol` | Deployed libraries that hold the large function bodies. They run through `delegatecall`, so storage and ACL ownership stay with `DeepPullGame` and the main contract stays under the 24 KB code size limit |
| `libraries/FheLookup.sol` | Select tree lookup, outcome word unpacking, saturating subtraction |
| `generated/LakeTables.sol` | Per lake zone: sorted thresholds, packed outcome words, `T_metal`, `T_valuable`, `T_treasure`; plaintext lookup used by `verifyRecord` |
| `generated/ContainerTables.sol` | Packed tier thresholds per container, content values |
| `generated/Catalog.sol` | Capacities, prices, SKUs, distances, fuel, tool class masks, cast intervals, the resident hook weight and hooked flag, mission definitions, museum points, tier masks |
| `interfaces/IDeepPullGame.sol` | External API, events, custom errors |

Whether the Zama library works unchanged inside deployed libraries is confirmed on the FHEVM mock in week 1 (section 21). If it does not, the fallback is separate contracts that share encrypted handles through explicit ACL grants, recorded in an ADR.

### 12.2 Storage model

```solidity
struct PlayerPublic {
    bool registered;
    uint8 location;              // 0 Town, 1..4 lakes
    uint8 vehicleClass;          // current vehicle, 1..4
    uint64 arrivalTime;
    uint64 lastCastAt;
    address sessionKey;
    uint64 sessionExpiry;
    uint8 cableLevel;            // 1..3
    uint8[4] magnetLevel;        // per class, 0 = not owned
    uint8[4] cargoLevel;         // per vehicle, 1..3
    uint16[4] fuel;              // per vehicle, fuel units (starter car unused)
    uint32[4] cargoEpoch;        // increases on every sale of that vehicle's cargo
    uint8 detectorLevel;         // 0..3
    uint8 scanCharges;
    uint64 scanChargeTime;
    bool bombKit;
    uint32 casts;
    uint32[4] castsPerLake;
    uint32[3] castsPerZone;
    uint32 trips;
    uint32 sales;
    uint32 purchases;            // finalized, fuel excluded
    uint32 exhibits;
    uint64 cosmeticsOwned;       // bitmask
    uint64 cosmeticsEquipped;    // packed slots
}

struct PlayerSecret {
    euint64 coins;
    euint64 lifetimeEarnings;
    euint32[4] cargoGrams;
    euint64[4] cargoValue;
    euint8 mapCount;
}

struct Cell {
    bool generated;
    euint16 roll;                // the resident; contract only, never revealed
}

struct CastRecord {
    uint8 lakeId;
    uint16 cellIndex;
    uint8 toolClass;
    uint8 vehicleClass;
    uint32 capacityGrams;        // public snapshot, used by verifyRecord
    uint32 cargoEpoch;
    uint64 timestamp;
    bool opened;
    uint8 exhibitState;          // 0 none, 1 requested (outcome), 2 requested (outcome and content code), 3 finalized
    bool beginnerLuck;           // public: the roll came from the lake's beginner table (section 8.4)
    bool sold;                   // public: sold on its own by sellItems (ADR 0019); a later cargo epoch also means sold
    bool bombKit;                // public: the Bomb Disposal Kit was owned at the cast (ADR 0019)
    euint16 roll;                // the roll this cast used; contract only until the season reveal
    euint8 result;               // 0..6, plus 8 when the cast met the cell's object (section 8.4)
    euint64 outcome;             // [value:24][grams:24][code:8]; zero unless Caught or Hazard
    euint16 contentCode;         // zero unless an opened container
}

struct ScanRecord {
    uint8 lakeId;
    uint16 centerCell;
    uint8 radius;
    uint64 timestamp;
    euint8[] signals;            // row by row over the clipped window
}

struct Museum {
    uint128 itemMask;            // codes 1..100 (ADR 0022)
    uint32 contentMask;          // codes 101..124
    uint32 points;
    uint64 pointsReachedAt;
}
```

Mappings: `players[address]`, `secrets[address]`, `playerList[]`, `sessionOwner[sessionKey]`, `cells[owner][lakeId][cellIndex]` (owner is the player for private lakes and `address(0)` for Quarry Lake), `records[address][]`, `scans[address][]`, `pendingPurchase[address]`, `museum[address]`, `firstFinder[code]`, `daySnapshot[address]` (the day and the public counters at the player's first action of that day), `missionClaimed[address][day]`, `finalEarnings[address]`, `recordsRevealed[address]`. The contract also stores, once, the leaf handles of the 16 lake tables (three zones and the beginner table per lake), of the container tables, and of the content value table (ADR 0019), and trivial encryptions of the constants it selects between.

### 12.3 ACL matrix

Permissions belong to a handle, not to a storage slot. Every write produces a new handle, so the grants below are applied again after every write. A grant that is not in this table must not exist.

| Handle | Contract (`allowThis`) | Player wallet (`allow`) | Public (`makePubliclyDecryptable`) |
|---|---|---|---|
| Cell roll | Yes | Never | Never |
| Cast record roll | Yes | Never | After season end, through `revealRecords` |
| Cast record result | Yes | Yes | After season end |
| Cast record outcome | Yes | Yes | On `exhibit`, and after season end |
| Cast record content code | Yes | Yes | On `exhibit`, and after season end |
| Coins, cargo weight, cargo value, map count | Yes | Yes | Never |
| Lifetime earnings | Yes | Yes | After season end, through `revealScores` |
| Scan signals | Yes | Scanning player only | Never |
| Purchase success flag | Yes | No | At request time |
| Intermediate values (lookup word, flags, unpacked fields) | Not stored | Never | Never |

Session keys never receive a grant.

### 12.4 Encrypted lookup design

**Table data.** For each lake zone, codegen emits `n` entries sorted by roll range: `lowerBound[k]` (16 bit, `lowerBound[0] = 0`) and `word[k]` (the packed outcome: value in bits 32 to 55, grams in bits 8 to 31, code in bits 0 to 7). Containers carry value 0; hazards carry their penalty as value. Tables are emitted as packed `bytes` constants, not as code.

**Select tree.** The lookup is a balanced binary search over the lower bounds:

```
node(lo, hi):
    if lo == hi: return word[lo]
    mid = (lo + hi + 1) / 2
    return FHE.select(FHE.ge(roll, lowerBound[mid]), node(mid, hi), node(lo, mid - 1))
```

This uses `n - 1` scalar comparisons and `n - 1` selects, and its sequential depth is one comparison plus `ceil(log2 n)` selects, instead of `n` selects in a chain. The current tables need at most 57 of each (47 before ADR 0022). The function is generic and iterative (it walks the arrays level by level); only the data is generated.

**Leaves.** `FHE.select` needs encrypted operands, so each leaf word is a trivially encrypted constant. The leaf handles are created once per lake zone by an initialization call during deployment, stored, and reused by every cast. Whether stored leaves or per cast trivial encryption costs less gas is decided by measurement and recorded in `GAS.md`.

**Unpacking.** `code = asEuint8(word)`, `grams = asEuint32(and(shr(word, 8), 0xFFFFFF))`, `value = shr(word, 32)`. Scalar shifts and masks are cheap.

**Classification.** `isEmpty = (code == 0)`, `isHazard = (code >= 58) and (code <= 61)` (a closed range since ADR 0022 put items at 62 to 100), `isContainer = (code >= 49) and (code <= 57)`. The detector and the treasure map compare the roll itself against `T_metal`, `T_valuable`, and `T_treasure`, with no lookup.

**Containers.** Each container's five cumulative tier thresholds (9 bits each) are packed into one constant. The constant is chosen with a select tree over the nine container codes, unpacked with scalar shifts and masks, and compared with the tier roll (cast to 16 bits). The tier index is the number of thresholds reached; the tier's value is chosen from six constants. The container type never becomes public.

**Content value.** `sellItems` reads the value an opened record's content added to the hold with the same tree, keyed by the content code: 8 entries, code 0 and the Torn Treasure Map worth nothing, every word in the value field of the outcome layout so that the shares of a batch add up in one `FHE.sum` (ADR 0019).

**Plaintext twin.** `LakeTables.lookupPlain(lakeId, zone, roll)` performs the same search on cleartext. `verifyRecord` and the Verification page use it, and a test asserts that both lookups agree for every table entry.

### 12.5 External functions

Caller: W = the player's wallet only, P = the player's wallet or active session key, A = anyone, O = owner.

| Function | Caller | Purpose |
|---|---|---|
| `register(address sessionKey, uint64 sessionExpiry)` payable | W | Create the player, authorize and fund the session key (section 8.1) |
| `setSession(address sessionKey, uint64 sessionExpiry)` payable | W | Replace or revoke the session key |
| `travel(uint8 destination, uint8 vehicleClass)` | P | Move between Town and lakes (section 8.3) |
| `towToTown()` | P | Return to Town when fuel cannot cover the way back |
| `cast(uint16 cellIndex, uint8 toolClass, uint16 anchorCell)` | P | Resolve one cast at the current lake (section 8.4) |
| `openContainer(uint256 recordId)` | P | Roll container contents (section 8.6) |
| `sellCargo(uint8 vehicleClass)` | P | Sell a vehicle's whole cargo in Town (section 8.7) |
| `sellItems(uint8 vehicleClass, uint256[] recordIds)` | P | Sell 1 to 8 chosen records of a vehicle's hold in Town (section 8.7, ADR 0019) |
| `requestPurchase(uint16 sku, uint16 quantity)` | P | Start a purchase in Town (section 8.8) |
| `finalizePurchase(address player, uint256 purchaseId, bytes cleartexts, bytes proof)` | A | Apply a purchase after KMS proof verification |
| `scan(uint16 centerCell)` | P | Detector scan at the current lake (section 8.9) |
| `useTreasureMap(uint16 cellIndex, uint16 anchorCell)` | P | Seed a high value cell in a private lake (section 8.10) |
| `claimMission(uint32 day, uint8 index)` | P | Claim a verified daily mission |
| `equipCosmetic(uint8 slot, uint8 cosmeticId)` | P | Equip an owned cosmetic |
| `exhibit(uint256 recordId)` | P | Ask for a public reveal of one catch (section 8.13) |
| `finalizeExhibit(address player, uint256 recordId, bytes cleartexts, bytes proof)` | A | Verify the proof and update the museum |
| `revealScores()` | A | After season end, mark lifetime earnings publicly decryptable |
| `publishScores(bytes cleartexts, bytes proof)` | A | Verify and store final earnings |
| `revealRecords(address player, uint256 fromRecord, uint16 count)` | A | After season end, reveal cast records in batches of at most 40 |
| `verifyRecord(address player, uint256 recordId, bytes cleartexts, bytes proof)` | A | Check one revealed record against the public table |
| `pause()` / `unpause()` | O | Emergency stop for new gameplay actions only |

View functions return public structs and encrypted handles (`bytes32`) for client side decryption. Every function that takes cleartexts and a proof builds the handle list itself from storage, in a fixed documented order, and never accepts handles from the caller.

### 12.6 Events

Events carry only public data: `PlayerRegistered(player, sessionKey)`, `SessionChanged(player, sessionKey, expiry)`, `Traveled(player, from, to, vehicleClass, arrivalTime)`, `Towed(player, vehicleClass)`, `Cast(player, lakeId, cellIndex, toolClass, recordId)`, `ContainerOpened(player, recordId)`, `CargoSold(player, vehicleClass, cargoEpoch)`, `ItemsSold(player, vehicleClass, recordIds)`, `PurchaseRequested(player, purchaseId, sku, quantity)`, `PurchaseFinalized(player, purchaseId, success)`, `Scanned(player, lakeId, centerCell, radius, scanId)`, `MapUsed(player, lakeId, cellIndex)`, `MissionClaimed(player, day, index, reward)`, `CosmeticEquipped(player, slot, cosmeticId)`, `ExhibitRequested(player, recordId)`, `Exhibited(player, recordId, code, contentCode, points, firstDiscovery)`, `ScoresRevealed()`, `ScoresPublished()`, `RecordsRevealed(player, fromRecord, count)`, `RecordVerified(player, recordId, consistent)`, `Paused()`, `Unpaused()`.

### 12.7 HCU budget

The Zama Protocol limits FHE work per transaction: the documentation publishes 20,000,000 HCU in total and 5,000,000 HCU of sequential depth for the current devnet. FHEVM v0.12 also introduced a per block limit; its value on Sepolia must be confirmed (section 21). The estimates below use the published price list: random value 23,000; 16 bit scalar comparison 55,000; select 55,000; 64 bit scalar shift or mask 34,000; 32 bit scalar comparison 84,000; 32 bit addition 125,000; 64 bit addition 133,000 to 162,000; 16 bit scalar remainder 580,000.

| Function | Main FHE work | Estimated total | Estimated depth | Budget rule |
|---|---|---|---|---|
| `cast` | Up to 2 random 16 bit rolls (the resident of a new cell, and the drifter, which also refills the cell) and an 8 bit coin, up to 57 comparisons and 57 selects (lookup), unpacking, about 37 resolution operations | Measured: 8.33 million (41.7%); 8.35 million for the first cast at a cell (6.82 and 6.84 million before ADR 0022) | Measured: 1.15 million (23.0%) | Below 50% of both limits |
| `cast` with beginner luck (ADR 0017) | 1 random 16 bit roll, up to 18 comparisons and 18 selects (lookup in the beginner table), unpacking, the same resolution; no cell, no coin | Measured: 4.02 million (20.1%; 3.28 million before ADR 0022) | Measured: 0.90 million (17.9%) | Below 50% of both limits |
| `openContainer` | 2 random values, select tree over 9 containers, threshold comparisons, tier and value selects, cargo and map updates | Measured: 2.63 million (13.2%) | Measured: 1.00 million (19.9%) | Below 30% |
| `scan`, 5 x 5 | Up to 25 random rolls, 50 comparisons, 50 selects | Measured: 6.08 million (30.4%) over untouched cells, 5.50 million over touched cells | Measured: 0.19 million (3.8%) | Below 50%; if exceeded, split the window into two transactions |
| `scan`, 3 x 3 | Up to 9 random rolls, 18 comparisons, 18 selects | Measured: 2.19 million (10.9%) over untouched cells, 1.98 million over touched cells | Measured: 0.19 million (3.8%) | Below 20% |
| `useTreasureMap` | Up to 2 random rolls, remainder, comparison, subtraction, addition, 2 selects | Measured: 0.95 million (4.7%) | Measured: 0.75 million (15.0%); the 16 bit remainder alone is 0.58 million | Below 10% of the total limit and 20% of the depth limit |
| `sellCargo` | 2 additions | Measured: 0.32 million (1.6%) | Measured: 0.16 million (3.2%) | Constant |
| `sellItems` | Per record: a cast, a comparison, a mask, a select (and a mask with the kit); per opened record a lookup over 8 entries (7 comparisons, 7 selects); one `FHE.sum`, unpacking, 2 additions, 2 saturating subtractions | Measured: 1.32 million (6.6%) for one record, 2.22 million (11.1%) for one opened record, 9.26 million (46.3%) for 8 opened records, the largest sale (ADR 0019; 8.60 million before ADR 0022 made the hazard check a closed range) | Measured: 0.39 to 0.69 million (at most 13.7%) | Below 50% of both limits; sets the batch cap of 8 |
| `requestPurchase`, `towToTown` | 1 comparison, 1 subtraction, 1 select | Measured: 0.30 million (1.5%) | Measured: 0.19 million (3.8%) | Constant |
| `claimMission` | 1 scalar addition | Measured: 0.13 million (0.7%) | Measured: 0.13 million (2.7%) | Constant |

Every row was measured on November 11, 2026 on the FHEVM mock of `@fhevm/hardhat-plugin-v3` 0.13.1 and is kept current in `packages/contracts/HCU.md`. For a fixed public state each of these produced one total and one depth: `cast` for all seven results and for a drifter (ADR 0015; before it, `cast` measured 6.63 million and 0.93 million of depth; ADR 0022 re-measured `cast` and `sellItems` on December 9, 2026 after the tables grew and the hazard check became a closed range), a beginner `cast` for a catch and a full cargo (ADR 0017), `openContainer` for a container, another catch, and a record without an outcome, `useTreasureMap` with and without a map, `requestPurchase` with and without enough coins, `sellCargo` with different cargo values, and `sellItems` for a catch, a hazard, an empty cast, and a closed container, for opened records with different contents, and for full batches with different mixes (ADR 0019). The two per transaction limits are confirmed by `MAX_HCU_PER_TX` and `MAX_HCU_DEPTH_PER_TX` in `@fhevm/host-contracts-cleartext` 0.13.1. `exhibit`, the finalize functions, and the reveal functions perform no FHE operation. Every function has an HCU measurement test, which fails when a function leaves its budget. Limits and prices change between protocol versions. If a function exceeds its budget, split the work across transactions. Do not remove features.

### 12.8 Gas budget

Every FHE operation is also an EVM call, and every stored handle needs ACL writes. A cast performs about 130 FHE calls and writes one record. Gas per function is measured on the mock and on Sepolia from week 1 and recorded in `packages/contracts/GAS.md`, together with:
- the per transaction gas limit in force on Sepolia and the margin of `cast` and `scan` below it;
- the Sepolia ETH a full progression needs (about 580 transactions), which sets the amount the client asks the wallet to send to the session key and the funding of judge wallets.

Measured on November 11, 2026 on the Hardhat 3 mock (details in `GAS.md`):
- The per transaction cap is 16,777,216 gas (EIP-7825). `cast` uses 9.6 to 10.4 million gas on a cell that was touched before (62% of the cap) and up to about 10.4 million on the first cast at a cell (62%; the mock's gas moves a little from run to run); before ADR 0022 widened the tables it was 7.9 to 8.5 million and about 8.9 million, and before ADR 0015 7.6 to 8.2 million and about 8.8 million. A beginner cast (ADR 0017) uses 5.0 to 5.3 million gas (32%; 4.2 to 4.5 million before ADR 0022). Gas, not HCU, is the tight budget of a cast.
- `scan` uses 3.0 to 3.3 million gas for a 3 x 3 window over touched cells and 4.1 to 4.4 million over untouched cells (the mock's gas moves a little from run to run); a 5 x 5 window uses 8.6 to 8.9 million over touched cells and 11.6 to 11.9 million over untouched cells, which is 71% of the cap and the largest transaction of the game. If Sepolia leaves less room than the mock, the 5 x 5 window is split into two transactions, as section 12.7 allows.
- `openContainer` uses 4.0 to 4.3 million gas, and a full `revealRecords` batch of 40 records 4.2 million.
- `sellItems` (ADR 0019) uses 1.5 to 1.6 million gas for one record, 2.5 to 2.7 million for one opened record, 4.3 million for 8 records none opened, and 10.9 to 11.1 million (66%) for 8 opened records, its largest sale, still below the 5 x 5 `scan` (ADR 0022 added about 0.1 million per record for the closed hazard range).
- `register`, `towToTown`, `sellCargo`, `requestPurchase`, `finalizePurchase`, `useTreasureMap`, `claimMission`, `exhibit`, `finalizeExhibit`, `revealScores`, `publishScores`, and `verifyRecord` stay below 0.7 million gas each; `travel`, `setSession`, and `equipCosmetic` below 0.1 million.
- `initLakeZone` needs 1.9 million gas for the smallest table (17 entries) to 6.2 million for the largest (57 entries), and 75.4 million for all 16 (ADR 0017 added the four beginner tables, ADR 0022 widened every table). Deploying a season costs about 96.9 million gas: 21.5 million for the nine libraries and the game (ADR 0019 added the content value table and `sellItems`), the rest for the tables.
- A full progression is 565 transactions and about 3.95 billion gas (359 casts of which 15 with beginner luck, 59 container openings, 24 round trips, 37 purchases; re-measured on December 9, 2026 after ADR 0022, 3.27 billion before it), 92% of it in casts. That is 3.95 ETH at a gas price of 1 gwei. Scans, maps, missions, cosmetics, and exhibits come on top.
- The mock stores the cleartext of every FHE result, which makes its gas depend on the values. These numbers size the budget and must be replaced by Sepolia measurements before the session key funding and the judge wallet funding are fixed.

### 12.9 Testing

- Hardhat tests on the FHEVM mock for every function: success paths, failure paths, HCU, and gas.
- ACL tests for every row of section 12.3: the player can decrypt what the matrix allows, other accounts and session keys cannot, and nobody can decrypt a cell roll or a record roll before the reveal.
- Constant work tests: for a fixed public state, HCU and gas of `cast` are identical across all seven results and whether the magnet met the cell's object or a drifter. A beginner cast has the same HCU for a catch and a full cargo (ADR 0017).
- Statistical tests: 10,000 rolls drawn on the mock with `FHE.randEuint16`, as a cast draws them, and mapped through the table of every lake zone; the observed distribution of Empty, hazards, containers, and each tier matches the generated table within five standard deviations, and the rolls are spread evenly over the 16 bit range. Together with the lookup tests this covers what 10,000 casts per lake zone would show, at a cost the test suite can afford (a cast takes about half a second on the mock).
- Lookup tests: the encrypted and plaintext lookups agree for the first and last roll of every entry of every table.
- Exploit regression tests: opening twice, opening after sale, selling from a lake, selling a record on its own twice (alone or named twice in one batch), selling records then the whole cargo then the same records again (every catch pays once), opening a container sold on its own, selling a record through another vehicle's hold, selling another player's records (ADR 0019), casting during travel, casting again before the tool interval has passed, catching a known object twice by casting at its cell back to back (it is caught once, then the cell holds a new object), drifters moving the cell's object (they never do), using a tool class the lake forbids, buying the retired permit SKUs, reaching and casting at every lake without any purchase while the tool class masks and the cable reach still hold (ADR 0014), casting or using a map past the cable's reach (the far bank from the near bank, a diagonal past the reach) or from an anchor that is not a shore cell (ADR 0016), using a map in Quarry Lake, finalizing a purchase twice, registering after the cap, and for beginner luck (ADR 0017): a new session key, the wallet itself, or registering again never resets the cast counter, a session key cannot register as a player of its own, the luck of one wallet never counts for another, and a beginner record that claims the hooked flag fails verification.
- Sepolia smoke tests for register, travel, cast, open, sell (whole hold and single records, ADR 0019), purchase, scan, exhibit, and the full reveal on a short season.
- `tools/economy-sim` reads the same generated tables as the contract.

---

## 13. Client architecture

### 13.1 Stack

React 19, Vite, PlayCanvas 2.24 with `@playcanvas/react` 0.11, Rapier (`@dimforge/rapier3d-compat` 0.19) (ADR 0010), wagmi 3, viem 2, `@zama-fhe/sdk` and `@zama-fhe/react-sdk` 3.7, TanStack Query 5, Zustand 5. Do not use `@zama-fhe/relayer-sdk` in the client (deprecated, unsupported from November 6, 2026).

### 13.2 Scenes

| Scene | Contents |
|---|---|
| World | Terrain chunks, roads, vegetation, sky, weather, animals, streamed by distance |
| Town | Scrap and antiques shop, workshop and garage, fuel station, museum, market stall, notice board, houses |
| Lake (x4) | Water shader, shoreline, fishing camera, cell grid overlay (stuck markers, detector signals, map marks), crane pads where applicable, ripples from other players' casts in Quarry Lake |
| Fishing mode | Cast aiming, rope or cable physics, magnet, strain animation, reeling and lifting sequences |
| Interiors | Shop counter, workshop, museum hall with display cases and plaques |

### 13.3 Transaction state machine

Every chain action follows: `idle -> preparing -> awaitingSignature -> pending -> confirmed -> decrypting -> done` (or `failed`). `awaitingSignature` occurs only for wallet transactions (`register`, `setSession`); session key transactions skip it. `decrypting` is skipped by actions that return nothing encrypted.

| State | Fishing animation |
|---|---|
| preparing | Player winds up or the crane swings out |
| pending | Magnet flies, sinks, bubbles, cable sways |
| confirmed | Cable tightens, tension builds |
| decrypting | Slow reel in, water churns |
| done | Item breaks the surface, or empty magnet, or strain creak and snap back (three intensities), or hazard explosion or defusal |

### 13.4 Session account

- The session key is a viem local account created in the browser at registration and stored in IndexedDB. It holds only gas money.
- The client watches its balance, warns before it runs low, and offers a top up (a plain transfer from the wallet) and a "Return unused gas" action. The balance is shown as the number of casts it pays for at the current gas price, with a cast budgeted at 9 million gas (the largest cast in `GAS.md` uses 8.24 million); below 5 casts the HUD warns and offers the top up.
- Judge links (section 18.3) carry a key in the URL fragment, which never reaches the server. The client imports it as the active account for that tab and shows a "Judge wallet" banner.

### 13.5 Decryption

- Permit gating with `useHasPermit` and `useGrantPermit` before the first decrypt; the permit is signed by the wallet, not the session key.
- Player data decrypted with `useDecryptValues`: per cast the result and the outcome word in one batch; coins, cargo, and map count on change.
- Every user decryption runs `sdk.decryption.decryptValues` (the call `useDecryptValues` wraps) with a 60 second deadline that aborts the relayer request through its `signal`, and requests for the same handles share one flight. The SDK default waits up to an hour while the relayer keeps a request queued; after the deadline the screen says the Zama network is slow, offers Try again, and the rest of the game stays usable; a failed read is tried again by itself.
- Public reveal values (purchase flags, exhibits, scores, records) with `useDecryptPublicValues`.
- The result of a cast and the success flag of a purchase are decrypted inside the transaction flow, which awaits them: the result with `sdk.decryption.decryptValues`, the call that `useDecryptValues` wraps, and the flag with the mutation of `useDecryptPublicValues`. A handle that was just written is asked for again for about 45 seconds while the coprocessors compute it.
- Decrypted values live only in memory and the SDK credential store. The SDK keeps its permit, transport keys, and decrypt cache in memory (`memoryStorage`), so a new visit asks the wallet for one permit signature.
- The private knowledge layer (stuck cells with strain bounds, detector signals, map cells, journal) is rebuilt from the player's own decrypted records and scans plus public events at every load. Nothing confidential is written to disk.

### 13.6 Presence without a backend

Other players exist in the world through public events only:
- **Notice board feed** in Town: registrations, purchases, museum registrations, first discoveries, mission claims.
- **Quarry Lake**: a ripple and a small boat marker where another player just cast.
- **Museum**: every player's collection, plaques, and the Curator board.

No positions are synced and no confidential value is ever shown for another player.

### 13.7 Input and devices

- Desktop: WASD or arrows to drive and to walk on foot, Shift held while walking to run, mouse to aim casts, E to interact (people, counters, doors, travel posts), F to get in and out of a vehicle, T to fish (at any shore of a lake: take out the magnet, or put it away), Tab for inventory, M for the map. Every key can be remapped in Settings.
- Mobile: virtual joystick, tap to aim, large touch targets.
- Gamepad (standard mapping): supported for driving, walking, and fishing. The left stick or the d-pad walks and steers, pressing the stick in while walking runs, the triggers drive and brake. A interacts, Y gets in and out of the vehicle, B closes (and puts the magnet away), X opens the inventory, Menu the map, View the journal. The left bumper fishes wherever the T prompt shows (the prompt then shows LB); while fishing it changes the magnet, and a press of the right bumper throws (on foot it jumps). The action, vehicle, and fish prompts show the pad's buttons (A, Y, LB) after the player last used a pad.

---

## 14. Screens and UX

| Screen | Contents |
|---|---|
| Landing | Title, short pitch, "How the secret lakebed works" panel, season instance selector (live, showcase), connect wallet |
| Onboarding | Funds check with faucet links, register and session key, permit, tutorial (section 8.19) |
| HUD | Coins (decrypted), vehicle, fuel gauge, cargo bar with cargo value, time of day, minimap, current zone, detector charges, map count, transaction status chip, session gas indicator |
| Map and travel | Destinations with distance, fuel needed, allowed vehicles, minimum travel time; every location is open (ADR 0014) |
| Fishing in the world | At the water's edge: free aim with a marker on the water (zone, stuck markers and strain bounds, detector signals with freshness, map marks shown on the cells near the aim), the aim held inside the cable's reach with a faint ring on the water at its edge and a line naming the cable level that reaches further (ADR 0016), the reason a throw cannot go (reach, interval, tool), one press to throw onto the marker (nothing to hold or charge: the aim already chose the cell), magnet selector, detector and maps in a small side card, one line of key hints, the result as a small toast; where most objects within reach are too heavy for the magnet in hand (read from the public tables only), one quiet line names the tool that lifts more (ADR 0014); no separate panel or canvas |
| Result card | Item model, name, tier color, weight, value; or Empty, Cargo Full, Hazard, Defused; or Stuck with the strain level and the weight bound in kg |
| Container opening | Shake, light in tier color, lid opens, item reveal, tier jingle |
| Inventory and cargo | Records per vehicle and cargo epoch, open actions, cargo value, unopened container warning; a Gear page with every owned vehicle, magnet, cable, hold, and tool at its level and the price of its next level |
| Merchant | Per vehicle hold: the hold's items with a checkbox and a quick "Sell" on each row, closed containers greyed with "Open first" and an open button, and a footer with "Sell selected (N): X coins" and "Sell all: Y coins" (ADR 0019) |
| Workshop and garage | Vehicles, magnet levels, cable, cargo upgrades, detector, Bomb Disposal Kit, paint, stickers, magnet skins, vehicle selection |
| Fuel station | Gauge per vehicle, fill up, tow information |
| Market stall | Hats, vests, boots |
| Museum | Own collection (124 entries), register a find, plaques, other players' collections, Curator and Tycoon boards |
| Notice board | Daily missions with progress and claim, public feed |
| Journal | Items (124 entries), wildlife (12), badges |
| Verification | After season end: every cast with roll, table entry, and result side by side, recomputed in the browser, with an on chain check button |
| Settings | Volume per channel (music, SFX, ambience, voices), subtitles of spoken lines on or off, graphics quality, controls, session key management, language (English) |
| Credits | Every third party asset with license |

UI copy rules: English, short, friendly, consistent tier names and colors: Junk (gray), Common (white), Uncommon (green), Rare (blue), Epic (purple), Legendary (gold). A two step purchase is always presented as one action with one progress indicator.

---

## 15. 3D assets

### 15.1 Style guide

- Grounded realism (ADR 0007): real proportions, smooth shading with weighted normals, PBR materials with a texture set baked for every model (1024 for vehicles, characters, and buildings, 512 for the rest), baked ambient occlusion in vertex colors. Never flat faceting or cartoon exaggeration.
- Scale: 1 unit = 1 meter. Y up on export. Origin at the base center.
- Poly budgets (triangles, LOD0): small item 2,500, container 4,000, magnet 3,000, vehicle 25,000, character 15,000, animal 8,000, building 20,000, tree 3,000, each with the lower levels of ADR 0007.
- Every custom asset is a Blender Python script in `assets-src/blender/`, run through the Blender MCP server, exported to GLB, and optimized with glTF Transform (Meshopt geometry, KTX2 textures). The full rules are in `docs/style-guide-3d.md`.

### 15.2 Sources

| Source | License | Used for |
|---|---|---|
| Poly Haven | CC0 | HDR environments, PBR texture sets for the material library, realistic props |
| ambientCG | CC0 | PBR texture sets for the material library and the terrain |
| Quaternius animated animal packs | CC0 | Ducks, chickens, buffalo, deer, dogs, cats, eagle, only where a species fits ADR 0007 after smooth shading and re texturing (verify each species, section 21) |
| Kenney and Quaternius kits | CC0 | Base meshes only, re shaded and re textured to ADR 0007; never shipped in their original cartoon look |
| Custom (Blender + MCP) | Original | Everything listed as custom below |

### 15.3 Asset list

| # | Group | Assets | Production |
|---|---|---|---|
| 1 | Terrain | Terrain chunks, wide roads, narrow forest roads, the weight limited pond bridge, mud patches, lake shores for 4 biomes | Custom |
| 2 | Vegetation and props | Trees, bushes, rocks, waterfall, fences, benches, lamp posts, road signs (weight limit, narrow road) | Kenney + custom |
| 3 | Town | Scrap and antiques shop, workshop with garage, fuel station with pumps, museum, market stall, notice board, 4 houses | Kenney/Quaternius + custom |
| 4 | Museum interior | Hall, 124 display slots (pedestals and wall cases), plaque frames, leaderboard boards | Custom |
| 5 | Landmarks | City River dock, lighthouse, quarry structures, rails, 2 crane pads, Village Pond jetty | Custom |
| 6 | Vehicles | Starter car, pickup with winch, heavy truck with hydraulic winch, crane truck, tow truck, 3 ambient cars | Kenney base + custom |
| 7 | Magnets and lines | 4 magnet sizes x 3 levels, hand rope, winch cable, crane steel cable | Custom |
| 8 | Player character | Rigged; animations: idle, walk, jog, cast, reel, strain (3 intensities), operate winch, operate crane, sweep detector, celebrate, disappointed | Custom |
| 9 | Cosmetics | 3 hats, 2 vests, boots, 3 paint finishes, 8 stickers, 4 magnet skins | Custom |
| 10 | Characters | Merchant (idle, talk, weigh), mechanic, fuel attendant, curator, street vendor, kid, angler | Custom |
| 11 | Animals | Duck, chicken, water buffalo, deer, dog, cat, eagle (Quaternius); mouse deer, monitor lizard, macaque, kingfisher, fireflies (custom, adapted from Quaternius rigs) | Mixed |
| 12 | Direct items | 48 models (section 10.1) | Custom |
| 13 | Containers | 9 models with shake and open animations (shared base meshes for chests and safes) | Custom |
| 14 | Hazards | 4 models, each with an armed and a defused state | Custom |
| 15 | Container contents | 24 models for the reveal animation and the museum | Custom |
| 16 | Tools | Metal detector (3 levels), Bomb Disposal Kit, map case with the Torn Treasure Map | Custom |
| 17 | Icons | 124 item icons, 12 animal icons, UI icons, rendered from models | Custom (rendered in Blender) |
| 18 | Effects | Water shader (4 biome presets), ripples, splash, bubbles, tier glow and sparkles, detector pulse, explosion, defusal puff, dust, rain | PlayCanvas shaders and particles |
| 19 | Sky and light | Day and night cycle, overcast, street lights | PlayCanvas |
| 20 | Branding | Logo, favicon, X thumbnail, video cover | Custom 2D |

### 15.4 Production order

Assets are produced in the order a judge meets them, not by category. Each batch is complete and shippable on its own.

| Batch | Contents | Why first |
|---|---|---|
| A | Village Pond scene and jetty, town exteriors, starter car, rope and Class 1 magnets, player character with cast, reel, and strain animations, angler, merchant, mechanic, Class 1 items, Tin Coin Box, Small Wooden Chest, water shader and core effects; crane truck, electromagnet, City River dock with crane pad, Sunken Car, Vault Safe, Royal Crown | Everything in the pitch video and in the first ten minutes of play |
| B | Pickup, heavy truck, winch magnets, Forest Lake, City River, Quarry Lake scenes, remaining direct items lake by lake, remaining containers, hazards, detector, Bomb Disposal Kit, fuel station, tow truck | The rest of the progression |
| C | Remaining container contents, museum interior, curator, street vendor, kid, fuel attendant, cosmetics, animals, icons, branding | Collection, endgame, and world life |

---

## 16. Audio

### 16.1 Sources and processing

- **SFX**: ElevenLabs Text to Sound Effects on a paid plan (commercial license). Use `loop: true` for continuous sounds. Generate 3 to 4 variations for frequently played sounds and pick randomly at runtime.
- **Voices** (ADR 0013): every subtitle line of the characters is spoken through ElevenLabs text to speech on the same paid plan, one premade voice per character (71 lines), and each character has a short non-verbal bark from the Sound Effects API. They play on their own `voice` channel; a line is matched by its speaker and exact text, so a voice says only what the subtitle shows.
- **Music**: CC0 only: FreePD, Kenney Music Jingles, OpenGameArt filtered to CC0. Eleven Music is not used unless the account is on the Pro plan or higher (Music terms restrict game use on lower plans).
- **Processing**: FFmpeg, MP3 at 44.1 kHz. Every file is brought to the integrated loudness of its category with one linear gain, so it keeps its natural dynamics (footsteps and cloth -32 LUFS, UI and ambience beds -30, nature and machines -28, tires, wind, and other effects -26, engines -24, jingles -22, impacts -20 with peaks at or below -3 dBTP, voices -18 compressed and limited; true peaks otherwise at or below -1 dBTP; the table is in the runbook `docs/runbooks/sfx-elevenlabs.md`). Loops are crossfaded into a seamless seam, silence is trimmed off one-shots. Recorded in `CREDITS.md`. Generated on 2026-12-06 in two runs: 431 SFX files for 242 slots and 71 lines, about 22 MB in all, fetched and decoded only when a sound first plays (never in the initial payload), with at most 160 MB of decoded samples kept at once.
- **Spatial audio**: Web Audio panning positioned from the PlayCanvas scene (listener on the active camera) for world sounds (waterfall, animals, engines, crane, traffic with Doppler), with distance attenuation, a low pass when a building stands between source and listener, and reverb zones (interiors, under bridges, Quarry Lake cliffs).
- **Prompt style**: natural and subtle, never hyped or cinematic. Every SFX prompt ends with "Realistic and natural, subtle, recorded at a natural listening distance, no exaggeration, no music, no speech, game ready." (grounded realism, ADR 0007; the musical stingers use a warm acoustic variant).
- **Dynamic sounds**: the runtime drives sounds from what happens in the game each frame: engine layers crossfaded by rpm and throttle per vehicle type, tire rolls by the surface under each wheel, skids from real slip and brake pressure, impacts by struck material and impulse with scrape loops, footsteps on the animation's foot contacts, and the fishing rig by its stage timeline. Result sounds play only after the player's own decryption; no sound reads lakebed contents or other players' data.

### 16.2 Sound effects

| Group | Sounds |
|---|---|
| Vehicles | Starter car engine, pickup engine, heavy truck engine, crane engine (loops), horn, brakes, gravel tires, mud, refuel, low fuel chime, tow truck |
| Class 1 fishing | Rope swing, splash, bubbles, hand reeling |
| Class 2 and 3 fishing | Winch motor, hydraulic pump, cable strain |
| Class 4 fishing | Crane creak, electromagnet hum, heavy metal clang |
| Outcomes | Empty magnet, heavy item breaking the surface, cargo full buzzer, strain creak in three intensities (Almost, Heavy, Immovable), cable snap back |
| Containers | Rattle, hinge creak, safe door, 6 tier jingles (same root note, rising grandeur), map unfold |
| Detector | Sweep loop, metal tone, valuable tone, empty tick, charge ready |
| Hazards | Warning alarm, small explosion, defusal click and sigh of relief |
| Town | Door bell, scale, sell, buy, level up, cosmetic equipped, notice board pin |
| Museum | Stamp, display case glass, plaque fanfare for a first discovery, set completed |
| UI | Click, hover, transaction success, transaction failed, panel open and close, badge unlocked, mission complete |
| Animals | Duck, chicken, buffalo, bird calls, wing flaps, twig snap |

### 16.3 Ambience and music

| Area | Ambience loop | Music |
|---|---|---|
| Town | Light street bustle | Relaxed acoustic |
| Village Pond | Chickens, breeze | Soft flute or slow guitar |
| Forest Lake | Birds, insects | Gentle ambient |
| City River | Flowing water | Relaxed acoustic |
| Quarry Lake | Cold wind, echoes | Mysterious, low register |
| Shop and workshop interiors | Door bell, tools | Cheerful loop |
| Museum | Quiet hall, footsteps | Soft piano |
| Night and rain | Crickets, rain | Follows the area |

---

## 17. Milestones

Today is November 11, 2026. Internal submission target: **December 14, 2026**, the deadline day (moved from December 13 by ADR 0023). The loop stays playable end to end on Sepolia from the end of week 2; asset batches run in parallel with code from week 1.

| Week | Dates | Deliverables |
|---|---|---|
| 1 | Nov 11 to Nov 17 | Monorepo scaffold and CI; game-data and codegen (tables, thresholds, catalog); contract core: register with session key, travel and fuel, cast with the select tree, sell, purchases; ACL, constant work, and lookup tests; first HCU and gas measurements on the mock and on Sepolia (validation items 1 to 5); TypeScript economy simulator reproducing the reference; Sepolia deployment pipeline. Asset batch A starts |
| 2 | Nov 18 to Nov 24 | Containers, detector, treasure maps, Bomb Disposal Kit, missions, museum, reveal and `verifyRecord`; full test suite; web client: providers, session account, permit, world blockout, driving, travel, fishing flow, HUD, all wired to Sepolia. Asset batch A complete |
| 3 | Nov 25 to Dec 1 | Town counters (merchant, workshop, fuel station, market stall), inventory, tutorial, journal, private knowledge layer on the grid; SFX generation; `tools/demo-bot`. Asset batch B |
| 4 | Dec 2 to Dec 8 | Museum, notice board, presence, leaderboards, Verification page, badges, day and night, weather, performance pass. Asset batch C. The showcase season moved to week 5 (ADR 0023) |
| 5 | Dec 9 to Dec 14 | **Showcase season** deployed Dec 13 (12 hours, ADR 0023), played, ended, and fully revealed and verified Dec 13 or Dec 14; **live season** deployed Dec 13 (30 days, ends Jan 12, 2027); judge wallets progressed; Sepolia QA on all supported browsers; documentation; pitch video recorded Dec 10 to Dec 11; X post Dec 12; submission Dec 14 |

---

## 18. Submission deliverables

### 18.1 Pitch video (3 minutes, real person, no AI voice or video)

| Time | Content |
|---|---|
| 0:00 to 0:20 | Hook: the crane lifts a sunken car out of City River |
| 0:20 to 0:45 | The problem: on a public chain anyone could read the lakebed, fish only the treasure, and replay bad casts |
| 0:45 to 1:35 | Gameplay: cast, encrypted result, a Stuck line with a strain reading, coming back with the crane, a container opening with a Legendary reveal, selling, upgrading from rope to crane |
| 1:35 to 2:05 | Private knowledge in the shared Quarry Lake: a detector scan only the player can read, rivals visible only as ripples |
| 2:05 to 2:35 | Under the hood: encrypted roll, encrypted table lookup, encrypted balance, session key so there is no popup, two step purchase reveal |
| 2:35 to 2:50 | Fairness: published odds, a museum registration with its KMS proof, the showcase season's Verification page and one on chain `verifyRecord` |
| 2:50 to 3:00 | Call to action: play link, repo, X handle |

### 18.2 X post

Introduce the game, show a GIF of the crane lift, explain in one post what is encrypted and why, link the demo and repository, tag Zama.

### 18.3 Judge access

Judges must be able to see the late game and the verification within minutes.

- **Judge links**: three pre-progressed testnet wallets on the live season (one at the rope stage, one with the heavy truck, one with the crane truck and a level 3 detector), each funded with Sepolia ETH. Their keys are given only in the submission form as one click links (`/play#judge=<key>`). They are never committed to the repository. The client shows a "Judge wallet" banner while one is active.
- **Showcase season**: the finished 12 hour season is selectable on the landing page. Its scores are published and its records are revealed, so the Verification page and `verifyRecord` work immediately.
- **Fresh start**: judges can also register their own wallet; the 32 player cap leaves room next to competitors and demo wallets.
- Demo and judge wallets are progressed manually and with `tools/demo-bot`, which plays through the same contract functions as any player and obeys the same on chain limits.

### 18.4 Documentation

README (overview, setup on Windows, architecture diagram, deployed addresses of both season instances, how to verify a cast), this PRD, ADRs, `HCU.md`, `GAS.md`, `CREDITS.md`, the season runbook (deploy, reveal, publish).

---

## 19. Non functional requirements

| Area | Requirement |
|---|---|
| Performance | 60 fps on a mid range laptop with integrated graphics, 30 fps on a mid range phone; at most 300 draw calls and 500,000 triangles per frame on the medium preset, 500 draw calls and 1,500,000 triangles on the high preset (ADR 0007) |
| Memory | At most 1.2 GB per browser tab on the high preset (desktop) and 600 MB on the low preset (phone), shown by the debug overlay. Measured on December 6, 2026 (section 21, item 11): 1.3 to 1.6 GB in Town and a plateau of 1.70 to 1.81 GB after visiting the lakes, over the budget; the low preset uses the same RAM as high |
| Loading | Initial payload at most 12 MB compressed; lake and region assets streamed on demand |
| Browser support | Latest Chrome, Edge, Firefox, Safari (desktop and mobile) with WebGL2 |
| Wallet UX | One wallet transaction and one signature to start a season; no wallet popup during play (optional gas top ups excepted) |
| Accessibility | Colorblind safe tier colors and detector signals (shape and label in addition to color), remappable keys, subtitles for all dialogue, separate volume sliders |
| Security | No secrets in the repository, no admin minting, immutable contracts, no confidential data in events or logs, ACL exactly as in section 12.3 |
| Reliability | Every transaction failure shows a clear message and a retry; pending purchases and exhibits can always be finalized later, by anyone |
| Observability | Client side error boundary with a copyable error report (no confidential values) |

---

## 20. Risks and mitigations

| Risk | Mitigation |
|---|---|
| A function exceeds HCU or gas limits | Measure from week 1 (section 21); budgets leave half of each limit free; split work across transactions; merge adjacent table entries to shrink the tree |
| The Zama library does not work inside deployed libraries | Tested in week 1; fallback to separate contracts with explicit ACL grants |
| Cast latency longer than the 20 second target | Animation covers the wait; scale all prices by the measured ratio and re-run the simulation; the 8 s minimum interval (ADR 0020) stays below the cycle and needs no change |
| Sepolia ETH needed per player is too high | Measure in week 1; reduce record writes; fund judge wallets generously; show the cost before registration |
| Hardhat plugin and `@fhevm/solidity` version mismatch with the testnet | Resolved in ADR 0001: Hardhat 3 with `@fhevm/hardhat-plugin-v3` and `@fhevm/solidity` 0.13.x, the FHEVM version the testnet runs. Recheck the Zama skills and docs before changing the pins |
| Quarry Lake crowded or empty | Deep scarcity is tuned in the simulator with contention; City River stays a private alternative; presence feed makes a quiet lake feel alive |
| A session key leaks | It can only play the game; the wallet revokes it with `setSession`; it never holds decryption rights |
| Large asset workload | Scripted Blender pipeline, shared base meshes, CC0 packs where possible, production order by judge visibility (section 15.4) |
| Unclear license of AI generated meshes | Use them only after confirming terms; otherwise model by script |
| Sepolia congestion or faucet limits | Keep funded backup wallets; the showcase season lasts 12 hours (ADR 0023), so it ends and is revealed with more than a day left before the deadline |
| Browser performance on phones | Quality presets, chunk streaming, aggressive mesh compression |

---

## 21. Validation items

These must be measured early and their results written back into this PRD, `HCU.md`, and `GAS.md`. Items 1 to 5 are due in week 1.

1. HCU usage of every FHE function against the current Sepolia limits, including the per block limit. Measured on November 11, 2026 on the mock for every function (section 12.7, `HCU.md`): all are within their budgets. Still open: the per block limit on Sepolia. `pnpm --filter @deeppull/contracts test:sepolia` reads it with `getGlobalHCUCapPerBlock()` of the `HCULimit` contract, found from the ACL of the SDK chain preset through the FHEVM executor, and writes it to `packages/contracts/SEPOLIA.md` (`docs/runbooks/sepolia-smoke.md`). The documentation publishes no value for it. Rehearsed on November 11, 2026 on the local cleartext stack, the same read returns 281,474,976,710,655 per block (the largest `uint48`, so no cap), 20,000,000 per transaction, and 5,000,000 of depth.
2. Gas of every function against the per transaction gas limit on Sepolia; Sepolia ETH for a full progression. Measured on November 11, 2026 on the mock for every function (section 12.8, `GAS.md`). Still open: the same measurements on Sepolia, which also decide whether the 5 x 5 scan stays one transaction. `test:sepolia` measures the core loop on a short Sepolia season (`register`, `travel`, `cast`, `openContainer`, `sellCargo`, `requestPurchase`, `finalizePurchase`) with the cost at the gas price paid, and the season reveal on that season measures `revealScores`, `publishScores`, and `revealRecords`; `scan` needs a detector and is measured separately.
3. The Zama library inside deployed (delegatecall) libraries; contract sizes. Measured on November 11, 2026 on the Hardhat 3 mock (spike of ADR 0001): FHE operations run unchanged inside a deployed library reached through delegatecall, and the calling contract keeps the ACL ownership. Contract sizes with every system, against the limit of 24,576 bytes: `DeepPullGame` 13,227 (54%), `CastLogic` 10,379, `ShopLogic` 10,273, and the other seven libraries between 4,783 and 6,364 (kept current in `GAS.md`).
4. Stored leaf handles versus per cast trivial encryption for the select tree. Measured in the same spike for a 48 entry table: 6.45 million gas with stored leaves against 9.10 million with per cast trivial encryption, at the same HCU (5.19 million in total, 0.41 million of depth). Storing the 48 leaves costs 5.31 million gas once per table. Stored leaves are used.
5. Cast cycle time per class on Sepolia (target 20 seconds for every class, ADR 0020), including user decryption of two handles. `test:sepolia` measures it for the rope in three phases (send, mine, and the decryption of result and outcome word) and writes it to `SEPOLIA.md`. Still open until it runs on Sepolia.
6. Batch limits of user decryption for a 25 signal scan, and of public decryption for 40 revealed records.
7. Response headers required by the Zama SDK worker on the hosting platform, and wallet popups under those headers. Found on November 11, 2026 (ADR 0002): the SDK 3.7.1 docs require no header; cross origin isolation only enables multi-threaded encryption, which the client never uses, so none is sent. The wallet check under the production headers on Sepolia is still open.
8. Economy simulation in TypeScript reproducing the reference, then extended with maps, missions, the Bomb Disposal Kit, and Quarry contention. Measured on November 11, 2026: `tools/economy-sim` reproduces the reference. With 500 players it reaches the final level at a median of 4 h 54 min (reference: 4 h 57 min), with 374 casts, 47 container openings, 25 round trips, and 2,500 coins of fuel; every step median is within 5% of a 4,000 player reference run; the detector saves about 5%, 15%, and 25% of the time, as in section 8.9. The four extensions are still open. Re-measured on December 6, 2026 after ADR 0014 (no permits, permit coins moved into the vehicles): the TypeScript simulator reaches the final level at a median of 4 h 45 min (reference: 4 h 51 min) with 376 casts, 46 container openings, 23 round trips, and about 2,440 coins of fuel; every step median stays within 5% of a new 4,000 player reference run; the detector saves about 8%, 16%, and 25%. Re-measured on December 6, 2026 after ADR 0015 (no cell cooldown, drifters): the TypeScript simulator reaches the final level at a median of 4 h 33 min (reference: 4 h 39 min) with 359 casts, 47 container openings, 22 round trips, and about 2,400 coins of fuel; the detector saves about 8%, 18%, and 24% (reference). Re-measured on December 7, 2026 after ADR 0016 (cable reach by distance from where the player stands, cable level 2 at 1,000 coins): the TypeScript simulator reaches the final level at a median of 4 h 31 min (reference: 4 h 34 min) with 345 casts, 51 container openings, 22 round trips, and about 2,400 coins of fuel; every step median stays within 5% of a new 4,000 player reference run; the detector saves about 6%, 13%, and 20% (reference: 9%, 14%, and 22%). Re-measured on December 9, 2026 after ADR 0022 (wider catch pools, 39 new direct items): the TypeScript simulator reaches the final level at a median of 3 h 44 min (reference: 3 h 43 min) with 356 casts, 55 container openings, 25 round trips, and about 5,180 coins of fuel; every step median stays within 5% of a new 4,000 player reference run (seed 7: 353 casts, 55 openings, 25 round trips, 5,274 coins of fuel); the detector saves about 6%, 9%, and 11% (reference: 6%, 8%, and 10%).
9. Availability and quality of each Quaternius animal species.
10. License terms of any AI generated mesh before use.
11. Memory per browser tab (section 19, ADR 0007 point 5). Measured on December 6, 2026 in headed Chrome on Windows with the GPU on, canvas 1920x1080, as the sum of the private working set of every Chrome process of the tab; VRAM counted separately. Development build on the local chain, without the Zama SDK WASM and worker (they add to these numbers on Sepolia). Full tables, top consumers, proposed savings, and their risks: `docs/perf/memory-2026-12-06.md`. The savings are not implemented yet.

    | Scenario | Total RAM | VRAM (dedicated) |
    |---|---|---|
    | Connect screen | 0.26 GB | 0.18 GB |
    | Town, low preset | 1.39 GB | 0.22 GB |
    | Town, medium preset | 1.42 GB | 0.30 GB |
    | Town, high preset | 1.29 GB (1.56 to 1.60 GB with audio running) | 0.33 GB |
    | Driving in Town with traffic | 1.42 to 1.45 GB | 0.38 to 0.39 GB |
    | At the lakes and back in Town after them | 1.46 to 1.70 GB | 0.38 to 0.51 GB |
    | Museum interior | 1.34 to 1.36 GB | 0.45 to 0.53 GB |
    | Peak | 1.81 GB | 0.53 GB |

    Leak check (12 minutes on high, every location visited): total RAM plateaus at about 1.70 to 1.81 GB after 5 minutes, with a slope of about 7 MB per minute over the second half and no runaway leak; a location's assets stay loaded after the player leaves it. Against the budget: 0.1 to 0.6 GB over 1.2 GB on high (0.1 to 0.4 GB after loading Town, 0.5 to 0.6 GB after the lakes), and the low preset at about 1.3 to 1.4 GB is far over 600 MB. Still open: the same measurement on Sepolia with a production build, and on a phone.

---

## 22. Glossary

| Term | Meaning |
|---|---|
| FHE | Fully homomorphic encryption: computing on encrypted data without decrypting it |
| FHEVM | Zama's EVM integration of FHE |
| HCU | Homomorphic Complexity Unit, Zama's per transaction FHE cost metric |
| ACL | Access control list deciding which addresses can use or decrypt a ciphertext handle |
| KMS proof | Signatures from the Zama key management network that a public decryption result is correct |
| Roll | The encrypted 16 bit random number that defines a lakebed cell |
| Outcome word | One encrypted 64 bit value packing item code, weight in grams, and value |
| Zone | Shore, Mid, or Deep ring of a lake |
| Class | Tool and vehicle tier from 1 (rope) to 4 (crane) |
| Tier | Rarity: Junk, Common, Uncommon, Rare, Epic, Legendary |
| Strain | The level reported with a Stuck result: Almost, Heavy, or Immovable |
| Record | One stored cast with its encrypted roll, result, and outcome |
| Cargo epoch | Public counter per vehicle that increases on every sale; tells whether a record is still in the cargo |
| Session key | Browser key authorized by the wallet to send gameplay transactions |
| Exhibit | Voluntary public reveal of one catch at the museum, proven by the KMS |
| Season instance | One immutable deployment of the game contract with fixed start, end, and player cap |
| Showcase season | A short finished season kept online so the reveal can be inspected |
| Crane pad | Fixed location where the crane truck can operate |
