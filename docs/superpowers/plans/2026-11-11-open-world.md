# Open World Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The game becomes a 3D world the player moves through: a region with roads from Town to the four lakes, vehicles driven with physics, a Town walked on foot where each counter opens at its character, lake scenes where the fishing happens on the water, a living world (day and night, weather, animals), audio, the tutorial, and every input device of PRD 13.7.

**Architecture:** One full screen React Three Fiber canvas sits behind the DOM screens that exist today. A pure layout module places Town, the lakes, and the roads in meters from the distances in `@deeppull/game-data`. A world store holds what the 3D world shows (on foot or driving, the area, the camera rig), never a confidential value. Each area is its own folder under `apps/web/src/scenes/`, mounted in one composition root. Chain state stays the source of truth: the world follows `location`, `vehicleClass`, and `arrivalTime`, and sends `travel` through the existing transaction machine. Every asset slot renders a placeholder made of primitives until the asset batches of PRD 15.4 replace it through the asset manifest.

**Tech Stack:** React 19.1.10, R3F 9.8.2, drei 10.7.9, three 0.187.0, `@react-three/rapier` 2.2.x (new, pinned, supply chain checked), Zustand 5, Vitest.

**Spec:** `docs/PRD.md` sections 5, 6, 8.2, 8.3, 8.19, 13.2, 13.3, 13.7, 14, 15, 16, 19; `CLAUDE.md` sections 2.3, 9, 10.

## Global Constraints

- Off chain systems never touch the chain and never affect outcomes; animals, weather, NPCs, and the day cycle never read confidential state (`CLAUDE.md` 9).
- Performance: 60 fps on a mid range laptop with integrated graphics, 30 fps on a mid range phone; at most 300 draw calls and 500,000 triangles per frame (PRD 19).
- Initial payload at most 12 MB compressed; areas stream by distance (PRD 19, 13.2).
- One unit is one meter, Y up (PRD 15.1). Low poly, flat shading, one shared palette.
- Accessibility: every action reachable without the 3D world (the existing panel buttons stay), reduced motion respected, subtitles for all dialogue, remappable keys, colorblind safe signals (PRD 19).
- Dialogue and any game number live in `@deeppull/game-data`; client presentation constants (vehicle handling, camera) live in `apps/web`.
- **As light as possible, still realistic:** every 3D task follows `docs/adr/0003-lightweight-rendering.md` (instancing, merged chunk geometry, LOD, streaming with `visible`, one sun and a Lightformer environment, baked vertex color shading, a water shader without reflection passes, adaptive DPR and quality, no React state in the frame loop, a lazily loaded world).
- **Minimal interface, little text:** every screen follows `docs/adr/0004-ui-direction.md` and `docs/style-guide-ui.md` (the world stays visible, values and icons before words, one brass action per view, rows not cards, the catch tag as the one memorable element, at most one line of help behind an info button).

## Design rulings

1. **Region layout.** Town is at the origin. Each lake lies on its own road leaving the town junction; the road length equals `distanceMeters` of the lake, so the layout reproduces the on chain distances. Roads are polylines with gentle curves; Forest Lake's road is narrow, Village Pond's road crosses the weight limited bridge. The region is about 3 km by 3 km.
2. **Driving and the chain.** Setting off sends `travel` (as the map screen does today). While the transaction is pending the vehicle waits at the start of the road. Once it is mined the player drives, or switches on "Drive for me", which follows the road at the normal speed of `DRIVE_SECONDS_PER_KM`. The world shows the arrival when the vehicle reaches the destination area and the chain time has passed `arrivalTime`; an honest drive is slower than the chain minimum, so the wait is normally zero. Reloading during a trip places the vehicle on the road at the share of the trip that the chain time says.
3. **Vehicle controller.** Rapier's `DynamicRayCastVehicleController` through `@react-three/rapier`; no extra controller package. Recorded in an ADR by Task 2.
4. **On foot.** In Town and at a lake the player walks (kinematic character controller of Rapier). Walking up to a character and pressing E (or tapping the prompt) opens that character's counter. At a lake, walking onto the jetty or the shore spot opens the fishing panel and frames the lake.
5. **One canvas.** The lake view inside `FishingScreen` moves into the world canvas: the fishing panel keeps its grid, the 3D lake shows the same grid overlay on the water, and the camera frames the lake while the panel is open.
6. **Placeholders and the manifest.** `apps/web/src/assets/manifest.ts` lists every model and sound slot with its path; a slot whose file is missing renders a primitive placeholder (models) or stays silent (audio). Asset batches fill the files later without code changes.
7. **Settings persistence.** Volume per channel, graphics quality, and key bindings are stored in `localStorage` (not confidential, per browser convenience), read through one settings store.

## Review Focus

1. **A trip after a reload or a failed transaction.** The vehicle must not leave before `travel` is mined, must not arrive before `arrivalTime`, and a reload mid trip resumes at the right place.
2. **Frame budget on a weak GPU.** Streaming, instancing, and the quality setting keep draw calls and triangles under budget; the debug overlay shows them.
3. **Keyboard focus between DOM and canvas.** Typing in a panel never drives the car; E and Tab work only when no input field has focus.
4. **Mobile.** Touch joystick and tap targets work in portrait and landscape; no page scroll while steering.
5. **The world leaking state.** No 3D effect depends on a decrypted value of the lakebed: a catch animates only after its own result is decrypted for the player, and other players appear only through public events.
6. **Text creeping back.** A new notice or paragraph on a screen breaks ADR 0004; reviewers count the words on each screen against the style guide.

---

### Task 0: Groundwork (lead)

**Files:** Modify `apps/web/package.json` (`@react-three/rapier`, exact version), create `apps/web/src/systems/world-layout.ts` (+ tests), `apps/web/src/state/world-store.ts`, `apps/web/src/state/settings-store.ts`, `apps/web/src/scenes/WorldCanvas.tsx` (composition root with one slot per area), `apps/web/src/assets/manifest.ts`; modify `apps/web/src/screens/GameBoard.tsx` to mount the canvas behind the screens.

- Produces: `placeOf(location: LocationId): { x: number; z: number }`, `roadOf(lakeId: LakeId): readonly RoadPoint[]` (`{ x, z, width }` from the junction to the lake), `pointAlong(lakeId, meters)`, `terrainHeight(x, z): number` (deterministic, flat on roads and in areas); `useWorldStore` with `mode: 'onFoot' | 'driving'`, `area: LocationId | 'road'`, `trip: { from, to, startedAt, arrivalTime } | undefined`, `focus: 'free' | 'fishing' | 'counter'`; `useSettingsStore` with `volume: { music, sfx, ambience }`, `quality: 'low' | 'medium' | 'high'`, `bindings`; `MODEL_SLOTS` and `SOUND_SLOTS` in the manifest.
- [ ] Supply chain check of the new package and its tree; layout tests (road lengths equal the game-data distances within 1 percent, roads meet at the junction, areas do not overlap); commit `feat(web): lay out the region and mount the world canvas`.
- [ ] The interface foundation of ADR 0004: the tokens of `docs/style-guide-ui.md` in `packages/ui/src/styles.css`, the self hosted typeface (`@fontsource/barlow-semi-condensed` 5.3.0, supply chain checked, credited, license stored), an icon set as inline SVG components in `packages/ui/src/icons/`, and the primitives `Sheet`, `Row`, `Stat`, `Gauge`, `IconButton`, `Tag`, `Chip` with tests; existing components restyled to the tokens. Commit `feat(ui): set the interface direction`.

### Task 1: Terrain, roads, and the region

**Files:** `apps/web/src/scenes/world/**`.

- [ ] Terrain chunks from `terrainHeight`, streamed by distance from the camera (load radius by quality), flat shaded, with a Rapier heightfield collider per loaded chunk; wide and narrow roads as ribbons along `roadOf`; the weight limited bridge with its sign; lake basins and shores for the four biomes; scattered placeholder props through instancing (trees, rocks, fences, lamp posts) excluded from roads and areas. Tests for the chunk selection and the scatter exclusion. Commit `feat(web): build the region terrain and roads`.

### Task 2: Vehicles and driving

**Files:** `apps/web/src/entities/vehicles/**`, `apps/web/src/systems/driving/**`, `docs/adr/NNNN-vehicle-controller.md`; modify `apps/web/src/screens/map/` to start a trip in the world.

- [ ] ADR (ruling 3). Four vehicles with handling per class (placeholder bodies sized like PRD 15.3), chase camera, keyboard, gamepad, and touch steering through the input system of Task 7, "Drive for me" along the road, ruling 2 for the trip (waiting for the mined `travel`, arrival gating, resume after reload, tow shown as a tow truck pulling the vehicle home). Tests for the trip state machine and the resume position. Commit `feat(web): drive between Town and the lakes`.

### Task 3: Town on foot and the characters

**Files:** `apps/web/src/scenes/town/**`, `apps/web/src/entities/characters/**`, `apps/web/src/entities/player/**`, `packages/game-data/src/dialogue.ts` (+ tests), `apps/web/src/screens/dialogue/**`.

- [ ] Town layout with placeholder buildings for the counters of PRD 5.4, the on foot player (ruling 4) with a third person camera, the seven characters with idle motion and an interaction prompt, E opens the matching panel, dialogue lines of PRD 5.4 in game-data (greeting, idle lines, reactions) shown with subtitles. Tests for the dialogue data (every character has its lines) and the interaction picker. Commit `feat(web): walk the town and talk to its people`.

### Task 4: Lake scenes and fishing on the water

**Files:** `apps/web/src/scenes/lake/**` (move `LakeScene` into the world), `apps/web/src/scenes/effects/**`; modify `apps/web/src/screens/fishing/FishingScreen.tsx`.

- [x] The lake scenes from the Blender locations (ADR 0008), 2026-11-15:
  - Models: the manifest marks a slot available when `tools/asset-pipeline` lists it in `available-models.generated.json`; every model draws one level of detail chosen by its distance from the camera (`assets/model-levels.ts`: `LevelSwitch` for mounted models in `ModelSlot`, per instance levels in `scenes/lake/level-instances.ts`). A mounted model's switch distances scale with its size from 0.25 to 1.25 times the preset's; the props a location repeats by the dozen scale from 0.05 to 0.6 times (`instancedLevelSwitches`: a pebble of 0.3 m leaves its finest level at about 4 m, trees take their coarser level past 30 m on medium), and small ones vanish past twice their second switch. Quantized positions, normals, and tangents are decoded to floats before any matrix is baked (`bakedGeometry`), which also fixes `slot-mesh.ts`; Meshopt decoding as before.
  - Region scatter (`systems/terrain/scatter-bands.ts`, `scenes/world/scatter-field.ts`): each kind draws in distance bands, one instanced batch each. Trees and large rocks show the asset's finest level within 0.3 of the first LOD distance (15 m on medium), its coarser level to the first distance, and then the placeholder (trees) or the coarser level to the second distance and the placeholder beyond (large rocks); bushes and small rocks fade to the placeholder at the first distance and vanish at the second. The near bands are sorted on the processor every 4 m of camera travel; where the endless far band begins the graphics card switches exactly at the distance, in the main and the shadow pass. Only trees and large rocks within the shadow reach plus 10 m cast shadows (`shadowCastDistance`), in the region and in the locations alike.
  - Locations (`scenes/lake/LocationScene.tsx`, `location-build.ts`, `systems/locations/location-data.ts`): the layout is fetched and checked with the contract of `@deeppull/game-data` (`parseLocation` over `parseShippedLocation`, the reader the pipeline checks its output with), the ground GLB stands at the lake site (or the bridge span middle) turned by its heading, every placement is instanced per asset type at `site.center + right * across + forward * toward` turned by `heading + PI + rotationY` (the convention of all three lanes, tested against their Blender to layout formulas and against `lakeCellCenter`), animals are skinned copies that idle under the location's root (hidden with it, idle offsets spread by their index), the water is drawn from the outline at its level (a simple transparent material), and the ground plus every structure (jetty, dock, crane pads, bridge, shore and embankment modules) get fixed trimesh colliders. Locations stream (ADR 0003, `systems/locations/location-streaming.ts`): nothing loads until the camera comes within the load radius plus the area plus 60 m of a location (in Town only Bridge Creek, and Village Pond on high); once loaded it stays and is shown within the load radius plus the area plus 120 m.
  - Fishing spot: the stance is the layout's `fishingSpot` at its `up`, facing the grid center. Walking up to it (or, for a deck higher than a step such as the City River dock, to the nearest dry point beside the structure) and pressing E opens the panel and puts the angler on the stance (height from a ray onto the location's colliders) for as long as the panel is open. On a location's ground the walk keeps to dry footing (a ray onto its colliders, sliding along the shore) and ignores the region heightfields; a player whose footing is water when the location appears (the placeholder shore can be the location's water) is moved to the nearest dry point (`nearestDryPoint`). The Village Pond angler character waits on dry land beside the jetty.
  - Seams: the terrain material discards fragments in the disc of every mounted location and along the channel corridors (`scenes/world/ground-holes.ts`); the region shore and the placeholder lake give way while a lake's location is mounted. Each level of a location's ground gets a skirt (`systems/locations/ground-skirt.ts`) from its rim polygon out to the circle and 0.5 m past it, sinking 0.25 m under the region terrain, so no sliver of the hole shows between the coarse rim edges and the circle (up to 0.31 m at Quarry Lake's coarsest level before; none at any level of the five grounds after). The creek and the City River are corridors of `world-layout.ts` (flat terrain, no scatter) whose ground is a strip with the location's cross section (`systems/locations/channel-mesh.ts`, `scenes/world/Channels.tsx`), its first row following the circle in steps of at most 1 m so it never reaches into the disc: the City River runs 640 m to each side of the lake's center (565 m past the area circle) with its layout `river.crossSection`, the creek 440 m to each side of the span middle (365 m past the circle) with the cross sections the pipeline measures on the Bridge Creek ground along the area edge (`creek` of its layout: 10 m across with the banks at 0, water at -0.78), both rising to the banks over their last 40 m. Without the Bridge Creek location the creek runs under the placeholder bridge with a placeholder bed. The old 19 m creek trench of `terrainHeight` is gone.
  - Bridge Creek: placed at the middle of the bridge span (392 m), the road ribbon leaves out the span while it is mounted (the approaches end at the span ends), `route.groundHeight` follows the road profile the pipeline measured on the location's ground and bridge (`span.profile`: the deck at 1.39 m, the approaches eased down to 0 at 20 m, 1.19 m at 10 m from the middle) while the location is in the scene, and the region's 40 m placeholder bridge, level with the road, stays until then. The placeholder bridge and the two region weight signs give way to the location's bridge and one sign once it is mounted.
  - Frame budget measured with the game's own modules on the shipped files (`scatter-bands.ts` over the chunk scatter, `LevelInstances` over the layouts; shadow pass included, every batch counted as drawn), region scatter plus every visible location: medium 116,000 (City River spot) to 297,000 (Forest Lake spot) triangles at the fishing spots and 312,000 on the Bridge Creek deck, at most 285,000 on any road point (200,000 of region scatter in the woods of the Forest Lake road), at most 37 draw calls; counting every loaded terrain chunk as drawn as well, at most 431,000 triangles and 95 draw calls against 500,000 and 300. Low at most 207,000 (260,000 with the terrain); high at most 733,000 (975,000) against its 1,500,000. Before this, the region scatter alone drew about 1.86 million triangles at the Quarry Lake spot on medium, and the Forest Lake location 464,000. Not yet measured on the debug overlay in a browser.
- [ ] Measure the lake areas on the debug overlay (fps, draw calls, triangles) on medium and low, including the region terrain and scatter around them, and compare with the computed frame budget above.
- [ ] KTX2 textures: the pipeline keeps PNG until KTX-Software is installed on the build machine; then add `KTX2Loader` with the Basis transcoder next to the Meshopt decoder in `assets/loaders.ts`.
- [ ] City River beyond its area: the strip copies the cross section only; the railing, piers, and brick pattern of the location's own continuation are not repeated past the circle.
- [ ] Rigged models play no actions yet except the idle of the animals a location places; the on foot rig animates only the placeholder figure. The player and the seven characters are placeholders again: the developer replaced their designs, their old GLBs were pruned by the pipeline on 2026-11-15, and the new ones are built later.
- [ ] Wearables, once the player renders worn cosmetics (it does not yet): bind the hats, vests, and boots to the player's skeleton (every wearable, the bucket hat C-178 included, is now skinned to a copy of the player skeleton; its `worn-fit.json` has no head socket matrix any more, and every `worn-fit.json` is refitted once the new player exists); apply the boots trouser tuck from `assets-src/asset for game/cosmetics/rubber-boots/worn-fit.json` (`how`); and, only while a vest is worn, an additive arm pose that turns each arm away from the torso about the shoulder by the smallest angle that keeps upper arm, forearm, and hand clear of the vest (the wearables handoff measured about 15 to 20 degrees more abduction in most actions, 12 degrees still leaving contacts; prototype in the wearables lane's `garment_clearance_prototype.py.txt`), with a test per action.
- [ ] Ruling 5. Water shader with four biome presets, the 3D grid overlay (cooldown murk, stuck markers with strain, detector signals with shape and label, map marks), the fishing camera, the cast animation per class driven by the transaction states of PRD 13.3 (rope throw, winch, crane swing), the result reveal (item breaks the surface, empty magnet, strain creak and snap back, hazard explosion or defusal), ripples and a boat marker for other anglers on Quarry Lake. Tests for the overlay mapping and the animation stage per state. Commit `feat(web): fish on the lake in the world`.

### Task 5: Living world

**Files:** `apps/web/src/systems/sky/**`, `apps/web/src/scenes/sky/**`, `apps/web/src/entities/animals/**`.

- [ ] Day and night cycle of 24 real minutes (morning fog, day, golden hour, night with street lamps and fireflies), sky and sun, weather states clear, overcast, and rain with ripples on lakes, decorative animals per area (idle, walk, flee from vehicles) as placeholders. Time of day in the HUD. Tests for the cycle phases and the weather schedule (deterministic from wall clock, never from game state). Commit `feat(web): bring the world to life`.

### Task 6: Audio

**Files:** `apps/web/src/systems/audio/**`; modify `apps/web/src/screens/settings/`.

- [ ] Audio manager with music, SFX, and ambience channels and volume from the settings store, ambience and music per area (PRD 16.3), positional sounds for engines and the waterfall, SFX hooks on the transaction states and outcomes (PRD 16.2), random pick among variations, silent when a file is missing, unlocked on the first user gesture. Volume sliders in Settings. Tests for channel mixing and slot selection. Commit `feat(web): play the sound of the world`.

### Task 7: Input, devices, and the debug overlay

**Files:** `apps/web/src/systems/input/**`, `apps/web/src/screens/debug/**`, `apps/web/src/screens/controls/**`.

- [ ] One input system for keyboard (WASD and arrows, E, Tab, M, remappable, ignored while a text field has focus), gamepad (driving and casting), and touch (virtual joystick, tap targets); key remapping in Settings; Tab opens the inventory and M the map; the debug overlay (fps, draw calls, triangles, chunk count) behind a key, with the PRD 19 budgets highlighted. Tests for the binding resolution and the focus rule. Commit `feat(web): play with keyboard, gamepad, or touch`.

### Task 8: Tutorial and credits

**Files:** `apps/web/src/systems/tutorial/**`, `apps/web/src/screens/tutorial/**`, `apps/web/src/screens/credits/**`, tutorial lines in `packages/game-data/src/dialogue.ts` (coordinate with Task 3: the tutorial adds its own export).

- [ ] PRD 8.19 steps 5 to 10 driven by real events (first `travel`, the first Caught, Empty, and Stuck, the first affordable purchase, the first sale, the magnet level 2 purchase, the first museum registration), skippable, tips replayable from the angler, progress stored per wallet in `localStorage` as step numbers only. Credits screen from `CREDITS.md` data. Tests for the step machine. Commit `feat(web): guide a new angler`.

### Task 9: The screens, minimal

**Files:** `apps/web/src/screens/**` except `fishing/` (Task 4 applies the same rules there), `apps/web/src/app/app.css`.

- [ ] Rework every screen to `docs/style-guide-ui.md`: the HUD becomes the compact top left values (coins, cargo gauge, fuel gauge, detector charges, map count) and the top right chip and clock; the place navigation becomes the icon dock plus sheets that open at the characters; the landing page keeps one line of pitch and turns "How the secret lakebed works" into three icons with details on demand; counters, inventory, journal, museum, map, settings, and the season pages become rows in sheets; catches, contents, sales, and museum finds show the catch tag; every paragraph of help is cut to at most one line behind an info button, and notices remain only for errors and required actions. Keep every accessible name and test id the tests use, or update the tests. Screenshot each screen before and after for the review. Commit `feat(web): make every screen minimal`.
