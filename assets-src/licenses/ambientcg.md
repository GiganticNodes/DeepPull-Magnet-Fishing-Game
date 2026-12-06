# ambientCG ground textures

The terrain draws three tiling PBR texture sets from ambientCG: grass on open ground, soil on banks and gentle slopes, and rock on steep and high ground. The paved ground draws four more (bug 112): granite setts for Town's square, sandy gravel for the paths, weathered concrete for the lots' forecourts, and worn asphalt for their driveways (the farms' packed earth reuses the soil layer). The pipeline step `pnpm --filter @deeppull/asset-pipeline ground` (`tools/asset-pipeline/src/ground/ground-textures.ts`) reads the source PNGs, packs roughness into the alpha of the color map, builds its own wrap-safe mip chain, and writes KTX2 files to `apps/web/public/assets/ground/`. The source files are not committed; they live in `assets-src/asset for game/_textures/ground/<Id>/` on the developer's machine.

- Library: ambientCG by Lennart Demes ([ambientcg.com](https://ambientcg.com)).
- License: CC0 1.0 Universal, public domain dedication, as stated on [docs.ambientcg.com/license](https://docs.ambientcg.com/license/) and on each asset page. Commercial use and redistribution are allowed, with no attribution required; the game credits the library anyway.
- Downloaded as the 1K PNG package of each asset, from `https://ambientcg.com/get?file=<Id>_1K-PNG.zip`: the terrain layers on 2026-12-05, the paving sets on 2026-12-06. Each package sits in its own folder `assets-src/asset for game/_textures/ground/<Id>/`; the pipeline writes the paving sets as `paving-<set>-albedo.ktx2` and `paving-<set>-normal.ktx2`.

| Asset           | Page                                                                       | Released   | Files used                                   | Zip SHA-256                                                        |
| --------------- | -------------------------------------------------------------------------- | ---------- | -------------------------------------------- | ------------------------------------------------------------------ |
| Grass004        | [ambientcg.com/a/Grass004](https://ambientcg.com/a/Grass004)               | 2021-03-28 | `_Color`, `_NormalGL`, `_Roughness` (1K PNG) | `9bdb8a28536f437e910824096dd8a3d8276d5186a27ad067dea4e2e762a6981b` |
| Ground067       | [ambientcg.com/a/Ground067](https://ambientcg.com/a/Ground067)             | 2023-07-05 | `_Color`, `_NormalGL`, `_Roughness` (1K PNG) | `78b7b361362814a9b8ea980f573a1d49da99afa706e2afc10feb4e19ba6b6b3b` |
| Rock030         | [ambientcg.com/a/Rock030](https://ambientcg.com/a/Rock030)                 | 2020-03-29 | `_Color`, `_NormalGL`, `_Roughness` (1K PNG) | `d3e0dc55fc46b093631f4d0009c934003c601e69df9aa4ba41a43db3807056ee` |
| PavingStones070 | [ambientcg.com/a/PavingStones070](https://ambientcg.com/a/PavingStones070) | 2020-07-19 | `_Color`, `_NormalGL`, `_Roughness` (1K PNG) | `ab81bd9ad76c50fce68d69de10a632640644d987581cc0856d8f6d3f66910d9e` |
| Ground062S      | [ambientcg.com/a/Ground062S](https://ambientcg.com/a/Ground062S)           | 2023-03-26 | `_Color`, `_NormalGL`, `_Roughness` (1K PNG) | `884dd8c3ff4e3a961afc6de044a7d845e081caf6fdc2d80ae03bde9ededb7c9e` |
| Concrete047A    | [ambientcg.com/a/Concrete047A](https://ambientcg.com/a/Concrete047A)       | 2025-10-09 | `_Color`, `_NormalGL`, `_Roughness` (1K PNG) | `3202a0984858f483e4af7003f1d8b19f68fafad60aa9247f5efa2fff8b0af341` |
| Asphalt031      | [ambientcg.com/a/Asphalt031](https://ambientcg.com/a/Asphalt031)           | 2024-10-20 | `_Color`, `_NormalGL`, `_Roughness` (1K PNG) | `121070920d28b281c84bb5ef4d7122f8dae45f53b35ca988237ddcfd1933bdb3` |

The roads and the fuel station's slab (bug 117) reuse these sets with no new files: the road ribbons draw Asphalt031 on the carriageway, Ground062S on the gravel shoulders and footpath mouths, and Ground067 on the forest track, and the fuel station's forecourt draws Concrete047A with oil stains added in the shader.

To update a layer, download a newer package into a new empty folder, record its page, date and hash here, and run the pipeline step again.
