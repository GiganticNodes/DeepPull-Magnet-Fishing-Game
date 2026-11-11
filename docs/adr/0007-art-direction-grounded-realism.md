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
3. **PBR materials** (metalness and roughness) from a shared material library of tiling texture sets: albedo, normal, and a packed occlusion, roughness, metalness map, 1024 by 1024, compressed to KTX2. The library covers painted metal, rusty iron, bare steel, wood, plastic, rubber, glass, concrete, asphalt, fabric, leather, skin, scales, foliage, bark, rock, soil, sand, and grass. Models reference library materials by name. Hero assets seen up close may carry their own texture set: the player character, the characters of Town, vehicles (1024), animals, and every catch: items, containers, contents, hazards, magnets (512). Detail finer than the polygon budget allows (scales, skin folds, rivets, wood grain, dents) is modeled on a high resolution copy and baked into the hero normal and albedo maps; the copy is never exported. Vertex colors still carry baked ambient occlusion and subtle tint variation.
4. **Polygon budgets** (triangles):

   | Asset                               | LOD0   | LOD1  | LOD2     |
   | ----------------------------------- | ------ | ----- | -------- |
   | Small item, content, hazard         | 2,500  | 800   | none     |
   | Container                           | 4,000  | 1,200 | none     |
   | Magnet with its line fittings       | 3,000  | 1,000 | none     |
   | Vehicle                             | 25,000 | 8,000 | 2,500    |
   | Player character, Town character    | 15,000 | 5,000 | 1,500    |
   | Animal                              | 8,000  | 2,500 | 800      |
   | Building                            | 20,000 | 6,000 | 1,500    |
   | Tree (with alpha tested leaf cards) | 3,000  | 800   | impostor |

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
- Today's flat placeholders are temporary and are replaced as the asset batches arrive.
- Music and ambience stream instead of being decoded whole, so audio stays out of the memory budget.
