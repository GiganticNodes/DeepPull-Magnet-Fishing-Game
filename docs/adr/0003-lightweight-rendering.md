# 0003: Lightweight rendering rules for the 3D world

- Status: accepted, amended by ADR 0007 on 2026-11-12
- Date: 2026-11-11

> **Amended.** The art direction changed to grounded realism (ADR 0007). Its rules replace the ones below on the palette material, flat colors, no post processing on medium, no reflection passes, and the triangle budget of the high preset. Every other rule here still holds.

## Context

The game must hold 60 fps on a mid range laptop with integrated graphics and 30 fps on a mid range phone, with at most 300 draw calls and 500,000 triangles per frame and an initial payload of at most 12 MB (PRD 19). The developer asked for the lightest build that still looks realistic. The world is one canvas with terrain, roads, a town, four lakes, vehicles, characters, animals, weather, and a day cycle.

## Decision

Every scene, entity, and effect follows these rules. Reviews reject code that breaks one without a measured reason.

**Draw calls first.** Draw calls cost more than triangles: the React Three Fiber docs advise staying at "a few hundred or less" and instancing repeated objects ([Scaling performance](https://r3f.docs.pmnd.rs/advanced/scaling-performance)).

- Repeated props (trees, rocks, fences, lamps, grass tufts, animals of one species) are `instancedMesh` or drei `Instances`.
- Static meshes of one terrain chunk are merged into one geometry per material at build time or chunk load.
- One shared palette material for all low poly assets (PRD 15.1), so merging is possible.
- drei `Detailed` gives large props two or three levels; distant trees fall back to a cheap low level.

**Stream, do not mount everything.** Terrain chunks and area content load by distance from the camera; the load radius depends on the quality setting. Content that comes and goes often is hidden with `visible` rather than unmounted, because mounting compiles materials and lights again ([Performance pitfalls](https://r3f.docs.pmnd.rs/advanced/pitfalls)). Fog matches the sky color and hides the streaming edge.

**Light like a postcard, not a film set.**

- One directional sun with shadows, one hemisphere light, and a small environment for reflections built from drei `Lightformer`s (no downloaded HDR file). No other real time lights; street lamps at night are emissive materials plus at most a few point lights near the camera.
- Shadow map 2048 on high, 1024 on medium, none on low; the shadow camera follows the player and covers only the near area.
- Ambient occlusion and contact shading are baked into vertex colors in the Blender scripts (`assets-src/blender/`), not computed per frame.
- ACES Filmic tone mapping and sRGB output; no post processing on low and medium.

**Water is a shader, not a mirror.** Scrolling normals, a depth tint, and a Fresnel term against the environment. No planar reflection or refraction render passes.

**Adapt at runtime.** `Canvas` uses `dpr={[1, 1.75]}` and `performance={{ min: 0.5 }}`; drei `PerformanceMonitor` reports when frames drop or recover. Amended 2026-12-04 (the picture went blurry while running on a busy machine): the world lowers the quality preset first and the pixel ratio only at the lowest preset, never below 85 percent of the sharpest ratio of the screen (so screens of ratio 1.5 and less keep their own ratio), and only after two slow verdicts in a row with a quiet time after every change; it raises the budget back in the reverse order, and after repeated swings it holds still for a minute instead of stopping for good (`apps/web/src/systems/adaptive-quality.ts`). The debug overlay shows the render resolution. The quality setting (low, medium, high) changes the load radius, shadows, LOD distances, and instance density. When only DOM screens change and nothing in the world moves, the frame loop may drop to on demand rendering with `invalidate()`.

**Keep React out of the frame loop.** No `setState` inside `useFrame` or pointer move handlers; values change on refs. Fast store values are read with `getState()` inside `useFrame`, not subscribed. Vectors, quaternions, and matrices used per frame are allocated once and reused. Geometries and materials are created once (`useMemo` or module scope) and shared. Motion uses `delta`. ([Performance pitfalls](https://r3f.docs.pmnd.rs/advanced/pitfalls))

**Assets are small before they ship.** glTF Transform dedup, prune, weld, quantize, and Meshopt compression (CLAUDE.md 10); textures, where any exist, as KTX2. Meshopt and Draco are never mixed in one pipeline. Poly budgets of PRD 15.1 hold.

**Physics stays simple.** Rapier with a fixed time step, a heightfield collider per loaded terrain chunk, boxes and capsules for everything else, sleeping bodies left asleep. Decorative animals and props have no rigid bodies.

**Load the world lazily.** The world canvas, Rapier, and the asset loaders are split from the landing page bundle and load after connecting a wallet, so the first screen stays small.

**Measure.** The debug overlay shows fps, draw calls (`gl.info.render.calls`), triangles, and loaded chunks against the PRD 19 budgets. Scene changes are checked with it before merging (CLAUDE.md 9).

## Consequences

- Asset scripts must keep one palette material and bake their shading into vertex colors.
- Effects that need extra render passes (reflections, screen space effects) are out unless a later ADR shows they fit the budget on the low preset.
- Agents building the world follow this file; reviewers check it.
