# 3D style guide

The rules every model follows. The decision behind them is `docs/adr/0007-art-direction-grounded-realism.md`; the performance rules are `docs/adr/0003-lightweight-rendering.md`. Read this file before modeling, and give it to any agent that models through the Blender MCP server.

## Look

Grounded realism: the lakes, the trucks, and the scrap look like a real place on a summer day, in a stylized way that stays light.

- Real proportions and anatomy. A car is car sized, a hand is hand sized, an animal has its real build.
- Smooth shading with weighted normals. Hard edges only where the real object has an edge.
- Natural, slightly muted colors. Wear, rust, mud, and wetness where the real object would have them; scrap from a lake looks like it.
- Never flat faceting, never cartoon exaggeration (big heads, chunky toy shapes, saturated primary colors).

## Units, axes, origin

- 1 Blender unit = 1 meter. Real world size.
- The model stands on z = 0 with its origin at the base center. A model with a front faces -Y in Blender, which becomes +Z in the game.
- All transforms applied before export.

## Polygon budgets

Triangles, counted after every modifier is applied. LOD1 and LOD2 are separate meshes in the same file, named `<slot>_LOD0`, `<slot>_LOD1`, `<slot>_LOD2`.

| Asset                                 | LOD0   | LOD1  | LOD2                           |
| ------------------------------------- | ------ | ----- | ------------------------------ |
| Small item, container content, hazard | 2,500  | 800   | none                           |
| Container                             | 4,000  | 1,200 | none                           |
| Magnet with its line fittings         | 3,000  | 1,000 | none                           |
| Vehicle                               | 25,000 | 8,000 | 2,500                          |
| Player character, Town character      | 15,000 | 5,000 | 1,500                          |
| Animal                                | 8,000  | 2,500 | 800                            |
| Building                              | 20,000 | 6,000 | 1,500                          |
| Tree (alpha tested leaf cards)        | 3,000  | 800   | impostor, made by the pipeline |

Spend triangles on the silhouette, not on details the camera never sees. No subdivision surface left in the export.

## Materials

- **Library materials.** A part made of a common material gets a Blender material named after the library entry: `lib_painted_metal`, `lib_rusty_iron`, `lib_bare_steel`, `lib_wood`, `lib_plastic`, `lib_rubber`, `lib_glass`, `lib_concrete`, `lib_asphalt`, `lib_fabric`, `lib_leather`, `lib_skin`, `lib_scales`, `lib_foliage`, `lib_bark`, `lib_rock`, `lib_soil`, `lib_sand`, `lib_grass`. The game replaces it with the shared texture set at load, so the model file carries no texture for it. Give such a material a plausible Base Color, roughness, and metalness so the preview in Blender reads right.
- **Hero texture sets.** The player character, the Town characters, vehicles (1024 by 1024), animals, and every catch: items, containers, contents, hazards, magnets (512 by 512) may have their own set: albedo, normal map (OpenGL, +Y), and ORM packed into one image (R occlusion, G roughness, B metalness). The script bakes them in Blender and saves them as PNG; the pipeline turns them into KTX2. Material name: `<slot>_hero`.
- **Bake the detail, keep the mesh light.** Detail finer than the budget allows (scales, skin folds, rivets, wood grain, dents, weld seams) is modeled on a high resolution copy (subdivision, displacement, procedural nodes are all fine there) and baked onto LOD0 into the hero normal, albedo, and ORM maps. The high resolution copy is never exported. This is what makes a light mesh read as real instead of flat.
- **No procedural shader nodes in an exported material.** glTF cannot carry Voronoi, noise, or bump nodes: bake them into the hero texture set, or use a library material.
- **Vertex colors** (attribute `Col`, exported as COLOR_0): baked ambient occlusion and subtle tint variation, multiplied over the material. White means no change; the darkest occlusion stays above 0.6.
- Albedo stays in the physical range: no pure black or pure white (sRGB 30 to 240).
- One UV map for textures, inside the 0 to 1 space, with no overlaps on hero sets.

## Rigs and animation

- One armature per model, at most 4 bone influences per vertex, at most 64 bones for characters and 40 for animals.
- Animation at 30 fps, in place (the game moves the model), every loop seamless (the first frame equals the last). Each locomotion action stores its ground speed in meters per second as a custom property `speed`, so the feet do not slide.
- Action names, exactly:
  - Animals: `idle`, `walk`, `flee`.
  - Player: `idle`, `walk`, `cast`, `reel`, `strain_almost`, `strain_heavy`, `strain_immovable`, `winch`, `crane`, `detector_sweep`, `celebrate`, `disappointed`.
  - Town characters: `idle`, `talk`, plus their own (the merchant's `weigh`).
  - Containers: `shake`, `open`. Hazards: `armed` and `defused` are two meshes, not actions.

## Files

- Script: `assets-src/blender/<group>/<slot>.py`, where `<group>` and `<slot>` are the names in `apps/web/src/assets/manifest.ts` (for example `animals/monitor-lizard.py`). Running it on an empty scene rebuilds the model exactly; nothing is edited by hand in the viewport. English comments, no em dash character.
- Export: `assets-src/build/<group>/<slot>.glb`, with hero textures next to it as `<slot>_albedo.png`, `<slot>_normal.png`, `<slot>_orm.png`. Nothing in `assets-src/build/` and no `.blend` file is committed; the pipeline writes the shipped file to `apps/web/public/assets/<group>/<slot>.glb`.
- glTF export: binary, +Y up, modifiers applied, normals, tangents, vertex colors, skins, all actions as separate animations, materials, no cameras, no lights, no Draco (the pipeline compresses with Meshopt).

## Done when

The script or the agent reports:

1. Triangles per LOD, vertices, size in meters (x, y, z), object, material, and bone counts.
2. The exported file re imported into an empty scene, with the same counts, materials, and every action playing.
3. Viewport screenshots in Material Preview: front, side, top, three quarter, one frame of each action, and one shot from the distance the game shows it at (15 m for an animal, 40 m for a building), to check the silhouette and the look from far away.
4. Third party parts listed with their source and license for `CREDITS.md`.

## Prompt for the Blender MCP

Run Claude Code from the repository folder so it reads `CLAUDE.md`, then:

```text
Build the <group>/<slot> model for Deep Pull with the Blender MCP, following
docs/style-guide-3d.md exactly (read it and docs/adr/0007-art-direction-grounded-realism.md
first). Reference image: <path>. Use it for shape, proportions, colors, and materials; the
game look is grounded realism, not a copy of the image and not a cartoon.
Real size: <size in meters>. Notes: <anything specific>.
Report every check of "Done when" before you finish. Do not commit.
```
