# Basis Universal transcoder

The client decodes the KTX2 textures of the models (ADR 0008) with the WebAssembly build of the Basis Universal transcoder, through the Basis workers of PlayCanvas (ADR 0010). PlayCanvas ships no transcoder of its own, so the build is vendored in `apps/web/vendor/basis/` and served at `/basis/` by `apps/web/vite.config.ts`.

- Work: Basis Universal, by Binomial LLC ([github.com/BinomialLLC/basis_universal](https://github.com/BinomialLLC/basis_universal)), its `webgl/transcoder` build.
- License: Apache License 2.0 ([license file upstream](https://github.com/BinomialLLC/basis_universal/blob/master/LICENSE)). The full text ships next to the files as `apps/web/vendor/basis/LICENSE.txt` and in the build as `basis/LICENSE.txt`.
- Taken from: the npm package `three` 0.187.0, folder `examples/jsm/libs/basis/`, which redistributes the unmodified build and names the same upstream and license in its `README.md`. The game used these exact files through three's `KTX2Loader` before the move to PlayCanvas, so the textures decode as they did.
- Files, unmodified, with their SHA-256:
  - `basis_transcoder.js`: `8478b5b6d6b74e7d3082b89f6417321d8d1dc0307f2b30d4484bb11b441696a1`
  - `basis_transcoder.wasm`: `6cf17dc889352c42e9acf8897107978d127005fe3386c36a0e3845e27967630a`
- `LICENSE.txt` is the standard Apache License 2.0 text (taken from the copy that ships with the `typescript` 5.9.3 package, line endings normalized to LF).

To update the transcoder, replace both files with a newer build from the upstream repository (or from a package that redistributes it unmodified), record the new source and hashes here, and check that the models still load in the browser.
