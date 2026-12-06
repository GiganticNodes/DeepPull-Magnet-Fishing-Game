# 0012: One settings file at the repository root

- Status: accepted
- Date: 2026-12-06

## Context

CLAUDE.md section 5 asked every workspace that needs variables to keep its own committed `.env.example` and git ignored `.env` (`.env.local` for Vite). In practice that meant three templates and up to three secret files (`apps/web`, `tools/asset-pipeline`, `tools/demo-bot`), each loaded a different way: Vite from its own folder, the asset pipeline through `src/env.ts`, the demo bot through Node's `--env-file-if-exists`. The developer asked for one place for every setting.

Putting every setting in one file has one real risk: Vite now reads a file that also holds the ElevenLabs key and the private keys of the demo and judge wallets. Vite exposes only variables whose name starts with `envPrefix` (`VITE_` by default) to the client, so a widened prefix, a `VITE_` variable that holds a key, or a `define` that copies `process.env` would publish them.

## Decision

**One file.** The repository has a single git ignored `.env` at its root, created from the committed root `.env.example` (`Copy-Item .env.example .env`). The template groups the variables by consumer (web client, asset pipeline and ElevenLabs, demo bot), keeps the non-secret defaults (`VITE_DEFAULT_SEASON=live`, `TOKTX_PATH`, `BOT_NETWORK`, `BOT_SEASON`, `BOT_TARGETS`, `BOT_FAST_FORWARD`), and ships every secret empty. No workspace keeps its own `.env`, `.env.local`, or `.env.example`. The `.gitignore` rules `.env`, `.env.*`, `!.env.example` cover the root file.

**One loader.** `@deeppull/config/env` (`packages/config/src/root-env.mjs`, no dependency: Node's `util.parseEnv`) finds the root by walking up to `pnpm-workspace.yaml`, never with a fixed number of `..`. A value set in the shell wins over the file, an empty value means "not set", and the loader returns names, never values. Each tool loads only the names it reads: the asset pipeline (`PIPELINE_ENV_NAMES` in `tools/asset-pipeline/src/env.ts`) never holds a wallet key, so none reaches Blender, FFmpeg, or toktx, and the demo bot (`BOT_ENV_NAMES` in `tools/demo-bot/src/config.ts`) never holds the ElevenLabs key. Its scripts no longer pass `--env-file-if-exists`.

**Vite reads the root.** `apps/web/vite.config.ts` sets `envDir` to the root found the same way (falling back to `apps/web` when no workspace file is above it). On the host, the `VITE_` variables still come from the project settings (ADR 0002). Turborepo hashes the root `.env*` files and the `VITE_*` variables into the web build, so a changed setting misses the cache.

**The secret exposure check.** The `deeppull:client-env-guard` plugin (`apps/web/src/lib/client-env-guard.ts`, tested in `client-env-guard.test.ts`):

- stops the dev server and the build when the resolved `envPrefix` is anything other than exactly `VITE_`;
- stops them when a `VITE_` variable (from a file or the shell) is named like a secret (`KEY`, `SECRET`, `TOKEN`, `PASSWORD`, `MNEMONIC`, `PRIVATE`);
- fails a build when any emitted file holds the value of a secret of the `.env` files Vite read: every non-`VITE_` variable named like a secret, split at commas so each bot key is checked alone, at least 8 characters long, and skipped when a `VITE_` variable holds the same value on purpose.

Errors name the variable and the file, never the value. The test also runs Vite's own `loadEnv` on a root-like file with fake secrets and checks that only the `VITE_` variables come out.

**Contract secrets stay in the keystore.** `SEPOLIA_RPC_URL` (for Hardhat), `SEPOLIA_PRIVATE_KEY`, `ETHERSCAN_API_KEY`, and `SEASON_OPS_PRIVATE_KEY` remain Hardhat configuration variables in the encrypted keystore outside the repository (CLAUDE.md sections 3.2 and 14, ADR 0005), set with `pnpm --filter @deeppull/contracts exec hardhat keystore set <NAME>`. Nothing loads the root `.env` into Hardhat. The template says so.

## Consequences

- One file to fill in. A new setting is added to the root `.env.example`, to the allow list of the tool that reads it, and to CLAUDE.md section 5.
- The build check does not scan for RPC URLs: `SEPOLIA_RPC_URL` of the bot may equal a public endpoint that the SDK preset already ships, and `VITE_SEPOLIA_RPC_URL` is public by design. A provider key belongs in the bot's variable, never in a `VITE_` one.
- The check covers values present in the `.env` files at build time. Secrets that exist only in a CI or host environment are kept out by the prefix and name checks, not by the value scan.
