# ambientCG ground textures

The terrain draws three tiling PBR texture sets from ambientCG: grass on open ground, soil on banks and gentle slopes, and rock on steep and high ground. The pipeline step `pnpm --filter @deeppull/asset-pipeline ground` (`tools/asset-pipeline/src/ground/ground-textures.ts`) reads the source PNGs, packs roughness into the alpha of the color map, builds its own wrap-safe mip chain, and writes KTX2 files to `apps/web/public/assets/ground/`. The source files are not committed; they live in `assets-src/asset for game/_textures/ground/<Id>/` on the developer's machine.

- Library: ambientCG by Lennart Demes ([ambientcg.com](https://ambientcg.com)).
- License: CC0 1.0 Universal, public domain dedication, as stated on [docs.ambientcg.com/license](https://docs.ambientcg.com/license/) and on each asset page. Commercial use and redistribution are allowed, with no attribution required; the game credits the library anyway.
- Downloaded on 2026-12-05 as the 1K PNG package of each asset, from `https://ambientcg.com/get?file=<Id>_1K-PNG.zip`.

| Asset     | Page                                                           | Released   | Files used                                   | Zip SHA-256                                                        |
| --------- | -------------------------------------------------------------- | ---------- | -------------------------------------------- | ------------------------------------------------------------------ |
| Grass004  | [ambientcg.com/a/Grass004](https://ambientcg.com/a/Grass004)   | 2021-03-28 | `_Color`, `_NormalGL`, `_Roughness` (1K PNG) | `9bdb8a28536f437e910824096dd8a3d8276d5186a27ad067dea4e2e762a6981b` |
| Ground067 | [ambientcg.com/a/Ground067](https://ambientcg.com/a/Ground067) | 2023-07-05 | `_Color`, `_NormalGL`, `_Roughness` (1K PNG) | `78b7b361362814a9b8ea980f573a1d49da99afa706e2afc10feb4e19ba6b6b3b` |
| Rock030   | [ambientcg.com/a/Rock030](https://ambientcg.com/a/Rock030)     | 2020-03-29 | `_Color`, `_NormalGL`, `_Roughness` (1K PNG) | `d3e0dc55fc46b093631f4d0009c934003c601e69df9aa4ba41a43db3807056ee` |

To update a layer, download a newer package into a new empty folder, record its page, date and hash here, and run the pipeline step again.
