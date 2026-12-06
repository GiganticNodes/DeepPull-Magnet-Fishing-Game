# 0007: Art direction: grounded realism

- Status: accepted
- Date: 2026-11-12
- Decided by: the developer

## Context

PRD 15.1 asked for low poly, flat shading, and one shared palette texture, and ADR 0003 built the rendering rules around it. The first integrated build (blocky placeholders in flat colors) and the first scripted asset (a monitor lizard) showed where that leads: a flat, cartoon look. The developer wants the opposite: a grounded, realistic look that is not flat and not cartoon, and accepts about 1 to 1.2 GB of memory per browser tab on a desktop for it.

Flat shading never made the game lighter (a flat shaded mesh needs more vertices than a smooth one); what keeps it light is the polygon budget, few materials, instancing, streaming, and compressed assets. Those stay.

## Decision

1. **Grounded realism.** Real proportions and anatomy, natural and slightly muted materials, wear, rust, dirt, and wetness where the real object has them. Not photographic detail, never cartoon exaggeration, never flat faceting.
2. **Smooth shading** with weighted normals. Hard edges only where the real object has an edge (a crate corner, a car panel). Flat shading is no longer used.
3. **PBR materials** (metalness and roughness). Every model carries its own baked texture set: albedo, normal, and a packed occlusion, roughness, metalness map, compressed to KTX2; 1024 by 1024 for vehicles, the player, the characters of Town, buildings, landmarks, and museum modules, 512 by 512 for everything else. Amended on 2026-11-12 after the crane truck test, which matched its reference sheet only because its texture was baked for it; the first version of this point gave own sets to hero assets only and used a shared library elsewhere. A small shared library of tiling sets (grass, soil, rock, sand, asphalt, concrete) remains for surfaces drawn in code: the terrain splat, generated roads, water edges. Detail finer than the polygon budget allows (scales, skin folds, rivets, wood grain, dents) is modeled on a high resolution copy or in detail shaders and baked into the normal and albedo maps; neither is exported. Vertex colors still carry baked ambient occlusion and subtle tint variation.
4. **Polygon budgets** (triangles):

   | Asset                                                | LOD0   | LOD1  | LOD2     |
   | ---------------------------------------------------- | ------ | ----- | -------- |
   | Small item, content, hazard, tool, wearable cosmetic | 2,500  | 800   | none     |
   | Container                                            | 4,000  | 1,200 | none     |
   | Magnet with its line fittings                        | 3,000  | 1,000 | none     |
   | Vehicle                                              | 25,000 | 8,000 | 2,500    |
   | Player character, Town character                     | 15,000 | 5,000 | 1,500    |
   | Animal                                               | 8,000  | 2,500 | 800      |
   | Building, landmark, museum module                    | 20,000 | 6,000 | 1,500    |
   | Tree (leaf cards or leaf clusters)                   | 3,000  | 800   | impostor |
   | Other prop, terrain module                           | 4,000  | 1,200 | none     |

5. **Frame and memory budgets.** The medium preset keeps PRD 19 for the mid range laptop with integrated graphics: 300 draw calls and 500,000 triangles per frame. The high preset may use 500 draw calls and 1,500,000 triangles. Memory per tab: at most 1.2 GB on the high preset (desktop) and 600 MB on the low preset (phone). The initial payload stays at most 12 MB: assets stream after the wallet connects.
6. **Light like a photograph of a summer day.** A physical sky and a prefiltered HDR environment (a CC0 HDRI from Poly Haven, at most 2k). On medium and high: screen space ambient occlusion, SMAA, a subtle bloom, and a color grade. On high: soft shadows with a 2048 map and cascades near the camera. Each post processing package is added only after the supply chain check and a measured frame cost.
7. **Water.** On high, a half resolution reflection and a depth based refraction tint; on medium and low, the shader of ADR 0003.
8. **Terrain** is texture splatted (grass, soil, rock, sand, mud) with triplanar mapping on slopes; instanced grass near the camera on medium and high.
9. **Sources.** Poly Haven (CC0 models, textures, HDRIs) and ambientCG (CC0 textures) come first for materials and props. Quaternius and Kenney packs are used only where a piece fits the direction after smooth shading and re texturing. Custom models stay scripted (`assets-src/blender/`): the script builds the mesh and its UVs, assigns library materials, bakes ambient occlusion into vertex colors, bakes the texture set of a hero asset, and exports GLB. AI generated meshes keep the rule of `CLAUDE.md` section 10.

## Consequences

- ADR 0003 keeps its performance rules (instancing, streaming, LOD, no React state in the frame loop, lazy loading, measuring with the debug overlay). Its rules on the palette material, flat colors, no post processing on medium, and no reflection passes are replaced by this ADR.
- `tools/asset-pipeline` compresses textures to KTX2 (UASTC for normal maps, ETC1S for albedo) next to Meshopt for geometry.
- The debug overlay reports geometry and texture memory against the budgets of point 5.
- Each asset takes more work; Poly Haven and ambientCG reduce it, and the batch order of PRD 15.4 holds.
- Own texture sets for every model cost about 3.5 MB of GPU memory per 1024 set and about 0.9 MB per 512 set after KTX2: roughly 280 MB if all 199 modeled assets were loaded at once, which streaming by area never does. Static meshes of different assets can no longer merge into one draw call by material; repeated assets still instance.
- Today's flat placeholders are temporary and are replaced as the asset batches arrive.
- Music and ambience stream instead of being decoded whole, so audio stays out of the memory budget.

## Measured

- 2026-12-06: the development build uses about 1.3 to 1.6 GB of RAM in Town and plateaus at 1.70 to 1.81 GB after visiting the lakes, over the 1.2 GB of point 5; the low preset loads the same assets as high. Decoded audio (up to 160 MB) is in the tab today. The decision is unchanged. Details and proposed savings: [`docs/perf/memory-2026-12-06.md`](../perf/memory-2026-12-06.md), summary in PRD 21, item 11.
