# Development debug API

Development builds of the web client put a small API on `window.__deepPullDebug` for browser checks: stand the player at a named spot, set the clock and the weather, bring a vehicle, pick a render preset, hold the traffic, choose a camera, wait until the world is loaded, and read the numbers of the debug overlay (F3). It replaces walking, driving, and fixed waits in scripted checks.

## Where it lives

- `apps/web/src/systems/dev-debug/`: the API (`debug-api.ts`), the named spots (`spots.ts`), the argument rules (`commands.ts`), the development camera store (`dev-camera.ts`), and the production guard (`production-guard.ts`). The pure parts have Vitest tests.
- `apps/web/src/scenes/DevDebug.tsx`: installs the API and draws the development camera inside the world canvas.
- `apps/web/src/scenes/WorldCanvas.tsx` loads `DevDebug` lazily under `import.meta.env.DEV`, so a production build contains none of it. The `deeppull:no-dev-debug` plugin in `apps/web/vite.config.ts` fails a production build that still holds the API's names, and `production-guard.test.ts` checks that nothing else imports it.
- `apps/web/src/systems/driving/placement-request.ts`: the one hook into the game, a request that the vehicle's next physics step moves the parked vehicle (used by `spawnVehicle`).

## Rules it keeps

- Off chain only. It never sends a transaction and never changes what the chain says. `jump` stands the player up through the game's own stand-up path (`requestSpawn`); it refuses while a trip is under way. A lake reached by `jump` is only scenery: its counters and fishing still need the real trip on the map, and `jump` says so in its `note`.
- No confidential data. Everything it reads or returns is public presentation state (the world store, the player's position, the load tracker, the render counters). It never reads decrypted values (CLAUDE.md section 9).
- `spawnVehicle(kind)` can show another vehicle class than the chain's: a presentation override for checks, cleared by `spawnVehicle('own')`. Travel and every transaction still use the chain's vehicle.
- `setPreset` writes the player's quality setting, which the browser keeps between visits.

## Commands

All commands return plain JSON. Commands marked "await" return a promise.

| Command                                          | What it does                                                                                                                                                                                                                                             |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `help()`                                         | Lists the commands and spots.                                                                                                                                                                                                                            |
| `spots()`                                        | The named spots.                                                                                                                                                                                                                                         |
| `status()`                                       | Mode, area, trip, quality, player and vehicle positions, the pinned sky, the camera, mounted locations.                                                                                                                                                  |
| `jump(spot)` await                               | Stands the player at a named spot or at `{ x, z, heading, y? }` (heading in radians, 0 faces +Z, north is -Z). Loads the spot's location first (a lake, Bridge Creek) and stands on its fishing approach.                                                |
| `waitReady({ timeoutMs })` await                 | Resolves when the loading screen is gone, no jump is under way, no file is in flight, every requested location is mounted, and 12 quiet frames over 0.7 s have passed.                                                                                   |
| `setTime('21:00')`                               | Pins the clock (`'hh:mm'`, a bare hour, or hours as a number). `setTime(null)` lets it follow the chain clock again.                                                                                                                                     |
| `setWeather(kind, intensity)`                    | `clear`, `overcast`, `rain`, `drizzle`, `heavy`, or `auto`; for rain an intensity of `drizzle`, `rain`, `heavy`, or a strength from 0 to 1. Keeps a pinned time.                                                                                         |
| `spawnVehicle(kind)` await                       | Parks the vehicle beside the player, facing the same way. `own` (default), `car`, `pickup`, `truck`, `crane`, or a class number.                                                                                                                         |
| `enterVehicle()` await                           | Puts the player at the wheel at once (no walk to the door). `E` beside the vehicle still plays the full boarding.                                                                                                                                        |
| `exitVehicle()` await                            | Gets out the game's own way (the interact key), after waiting up to 8 s for the vehicle to stand still; a vehicle still rolling returns `ok: false` with its speed.                                                                                      |
| `setPreset('low' \| 'medium' \| 'high')`         | Sets the render preset.                                                                                                                                                                                                                                  |
| `freezeTraffic(on = true)`                       | Holds the ambient traffic away for repeatable frames; `freezeTraffic(false)` lets it come back.                                                                                                                                                          |
| `camera(preset)`                                 | `behind`, `front`, `side`, `low`, `aerial`, `overhead`, or `game` (the game's own cameras); or `{ position, look }` for a fixed camera. Presets follow the player on foot or the vehicle.                                                                |
| `f3({ settleMs, hide })` await                   | Shows the debug overlay and returns its numbers: fps, draw calls, shadow calls, triangles, terrain chunks, resolution, preset, JS heap, and estimated GPU memory.                                                                                        |
| `flags({ lampsOff, blockDriverDoor, rawWalk })`  | Sets the older development switches and returns them.                                                                                                                                                                                                    |
| `aliases()`                                      | The older single-system globals reachable from the API.                                                                                                                                                                                                  |
| `lighting()`                                     | The preset the world renders at, every enabled light (type, strength, range, distance from the camera), the clustered lighting settings, and the sky's light levels.                                                                                     |
| `colliders(radius = 15, { x, z }?, { ground }?)` | The Rapier colliders whose box comes within `radius` meters of the player (the vehicle while driving) or of `{ x, z }`, nearest first: shape, box, size, body, collision groups, and a guess of the owner. The ground is left out unless `ground: true`. |
| `contacts()`                                     | What the vehicle's colliders touch now: the other collider, the contact normal, depth, and height over the body.                                                                                                                                         |
| `contactLog(on?)`                                | `contactLog(true)` starts logging the vehicle's contacts other than the terrain after every physics step (the last 200), `contactLog()` returns the log, `contactLog(false)` returns it and stops.                                                       |
| `showColliders(on = true, radius = 15)`          | Draws the colliders around the player or the vehicle as magenta lines through any wall (Rapier's debug render), the ground left out.                                                                                                                     |

## Named spots

Town spawn, Town square, Market, North hamlet, River outskirts, Bridge Creek bridge, Village Pond jetty, Forest Lake, City River quay, Quarry Lake, Roadside lot driveway. Names are read in any case; short aliases work too (`pond`, `quay`, `quarry`, `bridge`, `lot`, `square`). Every spot is derived from the public layout (roads, settlements, lots, dressing, the lake locations), so it follows layout changes.

## Older globals

The single-system globals stay where they are and are also reachable from the API: `sky` (`window.deepPullSky`), `traffic` (`deepPullTraffic`), `dressing`, `animals`, `ground`, `grass`, `far` (`deepPullFar`), `worldLoad` (`__deepPullWorldLoad`), `exit` (`__deepPullExit`), and `walk` (`__deepPullWalk`).

## Example

```js
const debug = window.__deepPullDebug;
await debug.jump('Village Pond jetty');
debug.setTime('21:00');
debug.setWeather('rain', 'heavy');
await debug.waitReady();
console.log((await debug.f3()).text);
```
