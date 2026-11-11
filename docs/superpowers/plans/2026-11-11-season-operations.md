# Season Operations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything needed to run the two season instances of the submission on Sepolia: deployment, reveal, measurement, the demo and judge wallets, judge links in the client, hosting, and CI, each with a runbook a person can follow.

**Architecture:** Season scripts live in `packages/contracts/tasks/` and run through Hardhat with the keystore variables. Decryption outside the browser goes through a Node entry of `@deeppull/fhe-client` built on the `node()` relayer of `@zama-fhe/sdk`, so scripts, the smoke test, and the demo bot share one configuration. The demo bot is the `tools/demo-bot` workspace of `CLAUDE.md` section 2.1 and plays through the same contract functions as any player.

**Tech Stack:** Hardhat 3, viem 2.55.19, `@zama-fhe/sdk` 3.7.1 (`@zama-fhe/sdk/node`, `@zama-fhe/sdk/viem`), Node 24. No new package beyond workspace links; adding `@zama-fhe/sdk` to the contracts and demo bot workspaces follows the supply chain procedure.

**Spec:** `docs/PRD.md` sections 8.14, 17, 18, 19, 21; `CLAUDE.md` sections 3.2, 4, 5, 14, 15, 16.

## Global Constraints

- Secrets only in the Hardhat keystore (`SEPOLIA_RPC_URL`, `SEPOLIA_PRIVATE_KEY`, `ETHERSCAN_API_KEY`) and in git ignored `.env` files with a committed `.env.example` (`tools/demo-bot`: `SEPOLIA_RPC_URL`, `BOT_PRIVATE_KEYS`). Judge keys appear only in the submission form.
- A season is one immutable deployment; scripts never redeploy over an existing deployment file.
- Every script works on PowerShell and POSIX shells and can be rehearsed against the local node (`--network localhost`) before Sepolia.
- No admin power over outcomes: the scripts call the same public functions as anybody.

## Design rulings

1. **Season windows.** `deploy:showcase` starts at the deployment block and lasts `SHOWCASE_SEASON_SECONDS`; `deploy:live` likewise with `LIVE_SEASON_SECONDS`. `SEASON_START` (ISO date) can move the start later. Both use `PLAYER_CAP`.
2. **Resumable reveal.** `reveal:<season>` reads `revealState`, `recordsRevealedOf`, and `recordCount` first and only sends what is missing, so it can be run again after any failure.
3. **Measurements on Sepolia** are written to `packages/contracts/SEPOLIA.md` by `test:sepolia` and copied into PRD section 21.
4. **Judge links** carry the judge wallet's key in the URL fragment. The client reads it once, removes it from the address bar with `history.replaceState`, holds the account in memory, and signs with it as the wallet (a custom wagmi connector over a viem local account). It is never logged, stored, or sent.
5. **Hosting headers** follow the Zama SDK documentation for its worker; the wallet connection is checked under those headers before merging (`CLAUDE.md` 3.3).
6. **No dependency cycle.** `@deeppull/fhe-client` depends on `@deeppull/contracts` for its codegen, so the contracts package cannot import `@deeppull/fhe-client/node`. The scripts that decrypt (reveal, smoke test) live in a new `tools/season-ops` workspace, which needs an ADR (`CLAUDE.md` 2.4); the contracts package keeps the script names of `CLAUDE.md` section 4 (`reveal:showcase`, `test:sepolia`) as thin wrappers that run them. The deployment needs no decryption and stays in the contracts package.

## Review Focus

1. **A secret in the repository or a log.** Scripts print addresses and hashes only; the judge key never reaches storage, logs, or a request.
2. **A second deployment over a live season.** The deploy script refuses when the deployment file exists.
3. **A reveal run twice or interrupted.** Every step reads the state first; a step someone else finished counts as done.
4. **A bot that breaks the rules.** The bot waits for intervals, cooldowns, and arrival like a player and never uses test controls on Sepolia.
5. **Headers that break the wallet.** Cross origin isolation can block wallet popups; the check runs with the real headers.

---

### Task 1: Node decryption in `@deeppull/fhe-client`

**Files:** Create `packages/fhe-client/src/node.ts` (entry `@deeppull/fhe-client/node`), tests; modify `package.json` exports.

- Produces `createNodeDecryption({ network, account, contract })` → `{ decryptOwn(handles), provePublicValues(handles) }` with `node()` on Sepolia and `cleartext()` on the local node, retrying fresh handles like the browser.
- [ ] Tests for the relayer choice and the retry; implement; commit `feat(fhe-client): decrypt from Node scripts`.

### Task 2: Season deployment

**Files:** Create `packages/contracts/tasks/deploy-season.ts`, tests of the window computation; modify `package.json` (`deploy:live`, `deploy:showcase`); create `docs/runbooks/season-deploy.md`.

- [ ] Window tests (ruling 1); the script deploys the Ignition module, writes `deployments/sepolia/<season>.json`, verifies the game and the libraries on Etherscan, refuses an existing file; rehearsal on the local node; runbook with the keystore setup. Commit `feat(contracts): deploy the live and showcase seasons`.

### Task 3: Season reveal

**Files:** Create `tools/season-ops/**` (workspace `@deeppull/season-ops`, `src/reveal-season.ts`, tests of the step planner), `docs/adr/NNNN-season-ops-workspace.md`; modify `packages/contracts/package.json` (`reveal:showcase`, `reveal:live` as wrappers, ruling 6); create `docs/runbooks/season-reveal.md`.

- [ ] Planner tests (ruling 2); the script runs `revealScores`, the public decryption and `publishScores`, then `revealRecords` in batches of `RECORD_REVEAL_BATCH_MAX` for every player; rehearsal on the local node after `evm_increaseTime`; runbook. Commit `feat(contracts): reveal a season with one command`.

### Task 4: Sepolia smoke test and measurements

**Files:** Create `tools/season-ops/src/sepolia-smoke.ts`, `packages/contracts/SEPOLIA.md` (written by the script); modify `packages/contracts/package.json` (`test:sepolia` as a wrapper, ruling 6), `docs/PRD.md` section 21.

- [ ] Register with a session key, travel, cast with each result class reachable, sell, buy; measure gas per function, the cast cycle time (send, mine, decrypt), and read the per block HCU limit; write `SEPOLIA.md`. Commit `test(contracts): smoke test and measure on Sepolia`.

### Task 5: Demo bot

**Files:** Create `tools/demo-bot/**` (workspace `@deeppull/demo-bot`, `.env.example`), tests of the policy.

- [ ] A policy that plays a wallet up to a target stage (rope, heavy truck, crane with a level 3 detector) along `MAIN_PROGRESSION`, obeying intervals, cooldowns, arrival, and fuel; decrypts its own results and balance through Task 1; `pnpm --filter @deeppull/demo-bot start`. Commit `feat(demo-bot): play demo and judge wallets`.

### Task 6: Judge links

**Files:** Create `apps/web/src/app/judge.ts`, a judge connector, the banner; tests.

- [ ] Ruling 4: parse `#judge=<key>`, remove it from the address bar, connect as the wallet, create a session key with `setSession` signed by the judge key, show the "Judge wallet" banner. Commit `feat(web): open judge links`.

### Task 7: Hosting and CI

**Files:** Create `apps/web/vercel.json` (or `netlify.toml`, decided in an ADR), `.github/workflows/ci.yml`; modify `README.md`.

- [ ] Headers per the SDK docs (ruling 5) and a browser check of the wallet under them; CI on `windows-latest` and `ubuntu-latest` running `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test`. Commit `chore: add hosting and continuous integration`.
