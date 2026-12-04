# Project status

Read this first in every new session, then read only the files your task needs. Update it when a task changes what is written here (in the same commit). Keep it under two pages: state, not history. Last updated: 2026-12-04.

## Where the work happens

- **Active branch:** `feat/playcanvas-engine`, checked out as a git worktree at `E:\Personal Project\1. Zama Protocol Project\11. Magnet Fishing Zama - playcanvas`. All game code changes go here. It is not merged into `main` yet.
- **Main tree** `E:\Personal Project\1. Zama Protocol Project\11. Magnet Fishing Zama` (branch `feat/open-world`, last three.js state at 99bad95f): use it only for asset work. `assets-src/asset for game/` (Blender scripts, `.blend`, source GLBs, reports, `_pipeline/`) is untracked and exists only there.
- `apps/web/public` in the worktree is a junction to the main tree's public folder. Never `git add` it. The asset pipeline writes shipped models there for both trees.

## How to run the game locally

1. Local chain (cleartext FHEVM, season `dev`): `pnpm dev:local` from the main tree (Hardhat node on 127.0.0.1:8545). The worktree needs `packages/contracts/deployments/localhost/dev.json` (gitignored, copied from the main tree) and a built `@deeppull/fhe-client`.
2. Client: from the worktree, `pnpm --filter @deeppull/web exec vite --port 5173 --strictPort`.
3. In a fresh browser: "Use the local test wallet", "Renew the session", "Sign the permit", then play or "Skip" the tutorial. All tools share this one test wallet; when a session drops, click "Renew the session".
4. Keys: WASD or arrows walk, Shift runs, E interacts (the "Drive" prompt gets in and out of the vehicle), M or the Map button opens the map, F3 shows the debug overlay.
5. Headless check: a Chrome DevTools driver (`cdp.mjs`, steps JSON: goto, wait, eval, clickText, key, down/up, shot) with `--headless=new --enable-unsafe-swiftshader --use-angle=swiftshader`. SwiftShader renders on the CPU: one browser at a time.

## Stack (since ADR 0010)

PlayCanvas 2.24.3 + @playcanvas/react 0.11.7 + standalone Rapier (@dimforge/rapier3d-compat 0.19.2). three.js, drei, and React Three Fiber are removed. Engine layer: `apps/web/src/engine/` (API in `engine/index.ts`, conventions in `engine/PORTING.md` section 6). Models: KTX2 textures (transcoder vendored in `apps/web/vendor/basis/`), Meshopt geometry. Blended pipeline materials draw a solid cutout pass first (`engine/scene/blend-passes.ts`).

## What works

Register, session key, permit, tutorial, town with animated NPCs, walking and running, vehicle driving with collisions and crash reaction, travel, fishing view, containers, inventory, selling, two-step purchases (with resume after reload), museum interior, notice board missions, journal, settings, credits, day and night cycle, weather, wildlife with the wildlife journal and badges, node outage recovery. Web tests: about 1120, all passing at the last run. Root `pnpm lint`, `typecheck`, `test`, `build` were green at 46edc480.

## In progress (2026-12-04, parallel bug-fix run, uncommitted)

- Vehicle: driver seated and visible, ride height, tires on the road, wheels spin and steer, GTA-style door open with `drive`, `enter_vehicle`, `exit_vehicle` player clips and door nodes in the vehicle assets.
- Leftovers: step colliders (museum steps, fuel station slab), NPC collider heights, fuel station forecourt collider, bridge and shore colliders, three buried props at Quarry Lake, a real `merchant-counter` asset, vest armhole refit, curator and merchant arm contacts.
- Blur when turning or running (adaptive pixel ratio suspected) and a rebuilt natural `jog` clip.
- GTA-style minimap (top right), full-map waypoints, road routing with distance.

## Open items after that

- Fishing view canvas does not follow the sky (time of day, weather).
- Static animals placed in lake location files are separate from the wildlife herds.
- React hook order warning in `Scatter` (`scenes/world/Terrain.tsx`).
- Touch controls have no run.
- Lake animals, fireflies, detector scans, treasure maps, fuel, and the other lakes were verified by tests only, not on screen.
- Audio: no sound files shipped yet (`AVAILABLE_SOUNDS` is empty). Icons. Payload size (about 165 MB, start set over budget).
- Environment assets: 12 Tripo turnaround prompts in `assets-src/asset for game/Prompt generate new asset/` wait for the developer's GLBs; terrain and road texturing (ADR 0007 points 3 and 8) not done.
- Merge `feat/playcanvas-engine` into `main` (developer decides).
- Sepolia deploy: prepared and rehearsed; waits for the developer's keystore secrets, funded wallets, and an explicit "deploy".

## Working agreements with the developer

- Chat replies in Indonesian; everything committed in native English, no em dash.
- Decide small asset questions by the recommended option and say so in one line; do not stop between plan steps.
- Ask the subagent model tier before the first subagent of a run (global rule); one agent per bug when the developer asks for "new chat per bug".
- The developer judges visuals: show screenshots, and Blender previews stay Filmic.
- Outward actions (deploy, push, merge) only on the developer's explicit request.
