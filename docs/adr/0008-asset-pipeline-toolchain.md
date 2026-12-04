# 0008: The asset pipeline toolchain (glTF Transform, Meshopt, KTX2)

- Status: accepted
- Date: 2026-11-15

## Context

The Blender lanes export every asset to `assets-src/asset for game/<category>/<slug>/<slug>.glb`: binary glTF with float positions, normals, tangents, and UVs, 16 bit vertex colors (the baked occlusion), one hero material with a baked albedo, normal, and ORM texture set (PNG, 512 or 1024 px), the levels of detail as separate mesh nodes `<slot>_LOD0`, `<slot>_LOD1`, `<slot>_LOD2`, and for characters, animals, containers, and machines a skin with named actions (`docs/style-guide-3d.md`). The five fishing locations arrive as `water-scenes/<slug>/<slug>.glb` (the basin ground) with a `layout.json` that places existing assets by asset id. The game loads models from `/assets/models/<group>/<id>.glb` (`apps/web/src/assets/manifest.ts`) through `GLTFLoader` with the Meshopt decoder (`loaders.ts`). PRD 19 caps the initial payload at 12 MB compressed. `CLAUDE.md` section 10 asks for glTF Transform with dedup, prune, weld, quantize, Meshopt, and KTX2 textures.

Two constraints shape the toolchain. Development runs on Windows and CI on Windows and Linux, so every step must run from Node without system tools the pipeline would have to install. And the dependency policy of the repository avoids native packages: every 4.x release of `@gltf-transform/functions` (and so the CLI) depends on `ndarray-pixels`, whose Node entry imports `sharp` at load time, which ships native libvips binaries.

## Decision

A private workspace `tools/asset-pipeline` (`@deeppull/asset-pipeline`, already in the layout of `CLAUDE.md` section 2.1) runs with `pnpm --filter @deeppull/asset-pipeline build`.

**Libraries.** `@gltf-transform/core` 4.5.1 reads and writes glTF; `@gltf-transform/extensions` 4.5.1 provides `EXT_meshopt_compression` (its writer does the encoding), `KHR_mesh_quantization`, and `KHR_texture_basisu`; `meshoptimizer` 1.1.1 (WebAssembly, the version already locked through `@types/three`) encodes, decodes, and reorders. All three are pure JavaScript or WebAssembly with no install scripts. `@gltf-transform/functions` and the CLI are not used because of `sharp`; revisit when a release reads pixels without it.

**Geometry transforms.** The five transforms live in `src/optimize/` and follow the glTF Transform defaults:

- prune: properties that only the root refers to; empty leaf nodes stay (attachment points) and no vertex attribute is dropped.
- dedup: byte identical accessors and textures, deeply equal materials.
- weld: vertices bitwise identical in every attribute.
- reorder: meshoptimizer vertex cache and fetch order, tuned for compressed size.
- quantize (`KHR_mesh_quantization`): positions on a 14 bit grid in int16, normals and tangents int8, UVs inside [0, 1] on a 12 bit grid in uint16, vertex colors and skin weights uint8 (weights sum to exactly 255). The dequantization of positions goes into the mesh node's matrix, or for a skinned mesh into its inverse bind matrices; that is exact only while the skinned node's world matrix is the identity (three.js binds a skin with it), which holds for all 60 skinned nodes of the current exports. A mesh whose node is animated, has children, is instanced, or is skinned under a transformed node keeps float positions and the report names it; no current export needs that.

Meshopt compression uses the FILTER method of glTF Transform: octahedral normals and tangents, quaternion rotations and exponential translations and scales in animations, and the already quantized positions and UVs unfiltered. Measured on the duck, the player, the crane truck, and the jetty, it is 7 to 17 % smaller than the QUANTIZE method.

**Every written file is verified.** The bytes are read back and must keep the triangles per level of detail, the mesh node names, and the animations; the bounds of every mesh may move by at most one quantization step; world space bounds of static nodes and bind space bounds of skinned nodes must match within 0.2 % of the extent. A file that fails is not written, the file of the previous run stays (see Outputs), and the run exits with code 1.

**Textures.** KTX2 needs KTX-Software's `toktx` 4 or later, found through `--toktx`, `TOKTX_PATH`, or `PATH`; the pipeline never installs it. Albedo and emissive (sRGB) become ETC1S, normal and ORM (linear) become UASTC with zstd supercompression, both with mipmaps, as ADR 0007 specifies. Without `toktx` the baked PNG textures are kept, the run prints one warning, and the report records the texture mode of every file (`png`, `ktx2`, or `none`). `--texture-mode ktx2` makes `toktx` required; `--texture-mode png` skips the search.

**One contract for the locations.** The five location slugs, the numbers of the lake site frame (area radius, fishing grid, water level, landing, road widths), the scale ranges, the structure assets, and the layout contract with both of its readers live in `@deeppull/game-data` (`src/locations.ts`): `validateLocationLayout` checks a Blender `layout.json`, and `parseShippedLocation` reads the shipped file. The pipeline checks every location JSON it writes with `parseShippedLocation`, the same function the game reads it with, so it never ships a file the game would refuse; `apps/web/src/systems/world-layout.ts` takes the shared numbers from there instead of repeating them.

**One source of truth for the mapping.** `src/mapping.ts` decides which asset fills which slot. Catalog slots are derived: the generation manifest title names the code (`Car Rim (code 7)`), checked against the name in `@deeppull/game-data`; wearable cosmetics match their game data name. Named slots are listed in `NAMED_SLOT_ASSETS`, assets without a slot in `NO_SLOT_ASSETS`, slots without an asset in `NOT_YET_PRODUCED`, each with its reason. The slot list comes from `manifest.ts`, parsed with the TypeScript parser and never imported, so the web app stays the owner of its slots. A test fails when a manifest slot or a generation manifest asset has no decision.

**Outputs.**

- `apps/web/public/assets/models/<group>/<id>.glb` for every asset that fills a manifest slot.
- `apps/web/public/assets/models/locations/<slug>.glb` for the location grounds and `apps/web/public/assets/models/locations/parts/<asset-folder>.glb` for the assets a location places that have no slot (shore modules, reeds, willow, and so on).
- `apps/web/public/assets/locations/<slug>.json`: the layout, validated against the location contract (frame, lake id, water level, the core square inside the water outline, the fishing spot outside the core square, no placement in the core square, the road corridor, or outside the area radius, the uniform scale rule), with the model URL of every placement. Notes are not shipped. For Bridge Creek the pipeline adds what the game needs before or without the geometry, measured on the exported GLBs (`src/location-measure.ts`): `span.profile`, the surface the road follows along its center line over the span (the ground's eased approaches and the deck of the structures the layout places, at their finest level, in steps of 0.5 m), which the vehicles drive on; and `creek`, the cross section of the creek along the area edge on both sides (in steps of 0.25 m over `CREEK_TOWARD_METERS`), where the game's channel strip continues it. A ground that cannot be measured fails its location.
- `apps/web/src/assets/available-models.generated.json`: the slots and locations that have a file, for the manifest to read.
- `tools/asset-pipeline/asset-report.json`: per file the source, output, sizes before and after, triangles per level of detail, vertices, texture mode, textures, and animations; the payload per group against the 12 MB budget; unmapped folders and slots; warnings and errors.

All JSON is written in the repository's Prettier style. Each output is rewritten only when its bytes change. A file is rebuilt when the hash of its source, the pipeline version, or the texture settings change (`--force` rebuilds everything). Outputs of a previous run that this run no longer produces (their source is gone, or nothing maps or places them any more) are removed. An output whose job fails in this run is kept instead, with its entries in the report and the available list, so one broken export or layout never removes what the game already ships: a failed read, optimization, or verification keeps the previous GLB, and a location whose layout breaks the contract, whose models failed, or whose ground cannot be measured keeps its previous JSON together with the ground and parts that JSON names. The run then exits with code 1, and the report lists what it kept under `kept`. A location that never had a valid run ships nothing. Without the Blender sources (a CI checkout) the run does nothing and leaves the committed outputs alone.

**Task graph.** `@deeppull/asset-pipeline#build` runs after `@deeppull/game-data` with the Turborepo cache off, because its inputs live outside the workspace (its own content hash cache keeps a rerun to a few seconds), and `@deeppull/web#build` runs after it.

**Deferred to later work of this workspace.** Icon rendering (PRD 15.3 group 17), audio conversion and FFmpeg `loudnorm` normalization (PRD 16.1), and the tree LOD2 impostors the style guide assigns to the pipeline. Each needs an external renderer or encoder and gets its own step and ADR when it is built.

## Consequences

- First run on 2026-11-15: 183 files (169 slots, 10 location parts, 4 location grounds) from 365.14 MB of sources to 250.87 MB, of which 210.69 MB are PNG textures and 40.18 MB geometry. Every output decodes with the Meshopt decoder of three.js 0.187. With PNG textures the full model set is about 21 times the 12 MB initial payload budget; reaching it needs KTX2 (installing KTX-Software 4 or later on the build machine) and a small initial set, with lake and region assets streamed on demand.
- The game must render one level of detail per model: the LOD nodes sit at the same place in one file. Positions are int16 normalized with the dequantization in the node matrix, so code that bakes a world matrix into geometry (`BufferGeometry.applyMatrix4`) must convert the position attribute to float first, or the values clamp to [-1, 1]. When KTX2 textures ship, the loader needs `KTX2Loader` with the Basis transcoder next to the Meshopt decoder.
- The transforms are maintained here instead of in a dependency. They are small, covered by tests, and checked by the verification of every written file.
