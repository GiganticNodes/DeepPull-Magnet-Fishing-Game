# ADR 0002: Hosting the game client on Vercel

- **Status:** proposed (accepted once the wallet check under the deployed headers passes, see Verification)
- **Date:** November 11, 2026
- **Decided by:** the coding agent, for review by the developer

## Context

`CLAUDE.md` section 3.3 leaves the host of `apps/web` open between Vercel and Netlify and asks for the response headers the Zama SDK worker needs, checked against the wallet connection before merging. The client is a static Vite build of a pnpm and Turborepo workspace. Building it runs the whole task graph of `CLAUDE.md` section 2.5: game data codegen, the contract compile (Hardhat downloads the Solidity compiler), the client bindings, and the Vite build.

Cross origin isolation (`Cross-Origin-Opener-Policy: same-origin` with `Cross-Origin-Embedder-Policy: require-corp`) is the header pair that often comes up with FHE in the browser. It changes how the page may talk to other windows and other origins, so it decides whether wallets keep working (plan Review Focus 5).

## Decision

### Headers

The client sends no cross origin isolation headers: no `Cross-Origin-Opener-Policy` and no `Cross-Origin-Embedder-Policy`.

Every response carries these security headers. None of them limits where scripts, workers, or network requests may come from or go to, or what a popup may do:

| Header                    | Value                                                        | Why                                                                                                                                 |
| ------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `Content-Security-Policy` | `frame-ancestors 'none'; base-uri 'self'; object-src 'none'` | No other site may frame the game. The session key sends moves without a confirmation, so a framed game could be clicked into moves. |
| `X-Frame-Options`         | `DENY`                                                       | The same rule for browsers that only read this header                                                                               |
| `X-Content-Type-Options`  | `nosniff`                                                    | A response is only run as the type it declares                                                                                      |
| `Referrer-Policy`         | `no-referrer`                                                | No address of the game leaves in a `Referer`. Nothing the game calls needs one; CORS requests still carry `Origin`.                 |

The content-hashed files of the build (scripts, styles, the SDK worker, and its WASM chunks) live in `dist/immutable/` (`build.assetsDir` in `apps/web/vite.config.ts`) and are cached for a year: `Cache-Control: public, max-age=31536000, immutable`. Vite's default folder `assets` is not used, because the asset pipeline writes models and audio without a content hash to `apps/web/public/assets/`, which Vite copies to `dist/assets/`. Those, and `index.html`, keep the host's default revalidation.

A script policy (`script-src`) is not set. Wallet extensions inject their provider into the page, and an injection through a script element is subject to the page's script policy: a wallet the page cannot find is exactly the breakage this decision must avoid. If one is added later, it must include what the SDK documents for its worker and WASM: `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self' blob:`, and a `connect-src` that allows the relayer and the RPC endpoints.

### Host

`apps/web` is hosted on **Vercel**, configured by `apps/web/vercel.json`:

- Root Directory `apps/web`, framework preset Vite, output directory `dist`.
- Install: `pnpm install --frozen-lockfile`. pnpm installs the whole workspace from a package directory (`recursiveInstall`, default true).
- Build: `cd ../.. && pnpm exec turbo run build --filter=@deeppull/web`, which runs the task graph with the Turborepo version of the lockfile.
- Single page app fallback: every path except `/immutable/` and `/assets/` rewrites to `/index.html`. Files take precedence over rewrites, and a missing hashed chunk or model answers 404 instead of HTML.
- Node.js 24 through `engines` in `apps/web/package.json` (`24.x`, matching `.nvmrc`).
- pnpm 10.19.0 through Corepack: the project variable `ENABLE_EXPERIMENTAL_COREPACK=1` makes Vercel use the `packageManager` field of the root `package.json`.

`vite preview` sends the same headers: the config reads `vercel.json` and fails when it meets a header pattern it cannot match, so the local check and the host cannot drift. The dev server sends none of them.

## Evidence

### What the Zama SDK requires

Checked against `@zama-fhe/sdk` 3.7.1, the version in `apps/web/package.json`:

- The reference of the `web()` transport (`docs/gitbook/src/reference/sdk/RelayerWeb.md` at tag `v3.7.1` of `zama-ai/sdk`, published as https://docs.zama.org/protocol/sdk/api-references/sdk/relayerweb) says WASM execution and caching are handled internally, with "no special cross-origin headers required". It names `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` as headers that enable multi-threaded WASM inside the worker, which shortens encryption.
- The security model of the SDK docs, section "Browser security headers", subsection "COOP/COEP headers" (https://docs.zama.org/protocol/sdk/concepts/security-model.md): "These headers are a performance setting, not a hard requirement." Without them `SharedArrayBuffer` is unavailable and the SDK falls back to single-threaded WASM, which is slower but fully functional. The subsection "Content Security Policy (CSP)" lists the directives a page with a CSP must allow (quoted in the Decision above).
- The installed code agrees. The worker bundle `node_modules/@zama-fhe/sdk/dist/esm/encrypt.worker.js` (it bundles `@fhevm/sdk` 0.13.2) probes for `SharedArrayBuffer` and WASM threads. When they are missing it logs "This browser does not support threads. Verify that your server returns correct headers" with the two header values, and continues single-threaded. The thread count belongs to the encrypt module (`@fhevm/sdk`, `_types/core/modules/encrypt/types.d.ts`: "Number of WASM worker threads. `0` means single-threaded mode.").
- Deep Pull encrypts nothing in the browser: no contract function takes encrypted input (`CLAUDE.md` section 7, rule 9), and the client only decrypts. The docs tie the thread pool to encryption, so isolation would speed up nothing the game does.

### What cross origin isolation would cost

- `Cross-Origin-Opener-Policy: same-origin` cuts the link between the game and any window it opens on another origin. Wallets that sign in a popup and report back through `window.opener` stop working.
- `Cross-Origin-Embedder-Policy: require-corp` blocks every cross-origin resource that does not send `Cross-Origin-Resource-Policy` (images, fonts, models, environment maps from a CDN) and every cross-origin frame that does not opt in. `credentialless` relaxes the rule for resources by loading them without credentials, but isolation still needs `Cross-Origin-Opener-Policy: same-origin`, so the popup problem stays.
- The client connects injected wallets today (`injected()` in `apps/web/src/app/wagmi.ts`) and the judge wallet of plan Task 6 signs in memory. Neither depends on popups, but isolation would gain nothing and would rule out popup wallets and third-party assets later.

### Host comparison

Facts from the Vercel and Netlify documentation, read on November 11, 2026:

| Concern                         | Vercel                                                                                                                                               | Netlify                                                                                  |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Turborepo                       | Builds Turborepo projects natively, with Remote Cache on Vercel and no setup: a deploy reuses the contract compile when the contracts did not change | Runs `turbo` like any other build command                                                |
| Node.js version                 | Default 26.x; `engines` in the package of the Root Directory overrides it, so `24.x` is set in `apps/web`                                            | Reads `.nvmrc` from the base directory                                                   |
| pnpm version                    | From the lockfile ("pnpm 9 or 10" for lockfile 9.0) unless `ENABLE_EXPERIMENTAL_COREPACK=1` is set                                                   | `packageManager` through Corepack                                                        |
| Headers and fallback            | `headers` and `rewrites` in `vercel.json`; files take precedence over rewrites                                                                       | `[[headers]]` and `[[redirects]]` in `netlify.toml`; files take precedence unless forced |
| Settings outside the repository | Root Directory, the Corepack variable, the `VITE_` variables                                                                                         | Package directory, the `VITE_` variables                                                 |

Netlify follows the repository pins with fewer settings. Vercel was chosen because it builds Turborepo projects natively: the remote cache keeps a deploy from recompiling the contracts when only the client changed, and the two pins it lacks are closed in the repository. Node 24 comes from `engines`. pnpm comes from Corepack; if the variable is ever missing, Vercel may pick another pnpm version, and `package-manager-strict-version=true` in `.npmrc` makes the build fail closed: pnpm either switches to the pinned version on its own (pnpm 10, `managePackageManagerVersions`, default true) or stops instead of installing. That matters for security, because pnpm 9 runs dependency lifecycle scripts, which pnpm 10 skips (README, Dependency policy).

## Consequences

- A Vercel project needs, once: Root Directory `apps/web` with files outside it included (the default), the environment variables `ENABLE_EXPERIMENTAL_COREPACK=1`, `VITE_DEFAULT_SEASON`, and optionally `VITE_SEPOLIA_RPC_URL`. The README lists the steps.
- The build on Vercel downloads the Solidity compiler like any first compile; the Turborepo cache skips the compile when the contracts did not change.
- The browser console may show the SDK warning about threads and headers. It is expected and harmless: the game never encrypts.
- Changing a header means editing `apps/web/vercel.json` only; `vite preview` follows it.
- Moving to Netlify later means translating `vercel.json` into `netlify.toml` and teaching the preview plugin to read it.

## Verification

Response headers of `vite preview` on port 4174, checked with HTTP requests on November 11, 2026: every path (including a deep route served by the single page app fallback) carries the four security headers and no `Cross-Origin-Opener-Policy` or `Cross-Origin-Embedder-Policy`; files under `/immutable/` also carry `Cache-Control: public, max-age=31536000, immutable`; `index.html` carries `Cache-Control: no-cache`.

Still to do before this ADR is accepted, in a browser with a wallet extension, under the real headers (a production build in `vite preview`, then the Vercel preview deployment): connect the wallet, register with a session key, sign the decryption permit, decrypt the balance, and play one cast without a wallet popup. A production build opens Sepolia seasons only, so the full check needs the first Sepolia deployment (plan Task 2). The README section Hosting lists the steps.
