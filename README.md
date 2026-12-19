# Deep Pull: Confidential Magnet Fishing

> A 3D magnet fishing game where nobody can see the lakebed, not even the game itself.

**Built for the Zama Developer Program Mainnet Season 5: Confidential Gaming**

[Play on Sepolia](https://deeppull-six.vercel.app) · [Live contract](https://sepolia.etherscan.io/address/0x3bC724eFab80C13BeFDF5A425cA20c4d54B42350)

Players drive between four lakes, throw magnets into the water, and pull up whatever iron hides on the lakebed: junk, antiques, sunken vehicles, safes, and treasure chests. Every lakebed cell, every catch, every container roll, every detector signal, and every coin balance is encrypted with Fully Homomorphic Encryption on the Zama Protocol. Players only learn what their own actions earn them. If this state were public, anyone could read the lakebed and the game would be over.

---

## Key Features

- **Encrypted lakebed**: the content of every cell is drawn with `FHE.randEuint*` inside the transaction and never leaves the chain in clear. Nobody can read a cell roll, not even the player who drew it.
- **Private catches**: each cast writes one record. Only its result, outcome, and content code are granted to the player's wallet, decrypted with one signed permit.
- **Encrypted weight checks**: the contract compares the item's encrypted weight with the magnet's capacity and the hold's free space. Too heavy, and the magnet gets stuck.
- **Constant work**: every cast performs the same FHE operations and costs the same gas whatever the outcome, so gas and events reveal nothing.
- **Blind shop**: a purchase checks the encrypted balance against the price. Only a yes or no flag is made public, and it is verified on chain with a KMS proof.
- **Shared Quarry Lake**: one lakebed for every player. You see other anglers on the shore, never what they pull up.
- **Verifiable fairness**: after the season every roll is revealed with a proof, and anyone can check each result.
- **No wallet popups while playing**: a session key sends gameplay transactions and never receives a decryption right.

## What Stays Encrypted

| State                                   | Type                           | Who can decrypt                                          |
| --------------------------------------- | ------------------------------ | -------------------------------------------------------- |
| Cell roll (what lies in a cell)         | `euint16`                      | Nobody until the season ends                             |
| Cast result, outcome word, content code | `euint8`, `euint64`, `euint16` | The player; public after the season                      |
| Coins and cargo value                   | `euint64`                      | The player only                                          |
| Cargo weight                            | `euint32`                      | The player only                                          |
| Torn Treasure Map count                 | `euint8`                       | The player only                                          |
| Lifetime earnings                       | `euint64`                      | The player; public after the season for the final scores |
| Detector scan signals                   | `euint8`                       | The scanning player only                                 |
| Purchase success flag                   | `ebool`                        | Public at request time (yes or no only)                  |

Public on purpose: location, vehicle, upgrade levels, fuel, and prices. These are game rules, checked on chain.

## Architecture

```
┌──────────────────────────────────────────────────────────┐
│  Game client (apps/web)                                  │
│  React 19 + PlayCanvas + Rapier, Vite                    │
│  • 3D world, driving, fishing, shops, museum, journal    │
│  • Session key sends gameplay transactions (no popups)   │
│  • @zama-fhe/react-sdk decrypts the player's own values  │
└───────────────┬──────────────────────────▲───────────────┘
                │ travel, cast, sell, buy  │ permit + user decryption
┌───────────────▼──────────────────────────┴───────────────┐
│  DeepPullGame (packages/contracts), one per season       │
│  • Storage and external API                              │
│  • Logic libraries via delegatecall: Cast, Container,    │
│    Lakebed, Shop, Town, Museum, Player, Reveal           │
│  • Generated lake and container tables (game-data)       │
│  • FheLookup: balanced select tree over a packed word    │
└───────────────┬──────────────────────────────────────────┘
                │ FHE operations, ACL, public decryption
┌───────────────▼──────────────────────────────────────────┐
│  Zama Protocol on Ethereum Sepolia                       │
│  FHEVM coprocessor · KMS · Relayer                       │
└──────────────────────────────────────────────────────────┘
```

An optional Supabase project indexes public events to speed up the activity feed (ADR 0024). It never holds a key, a permit, or a decrypted value, and the game falls back to the chain when it is down.

## How a Cast Works

1. The player casts at a cell of the lake they stand at. Public rules (location, reach, cast interval, tool class) are checked in clear.
2. If the cell was never touched, its roll is drawn with encrypted randomness and granted to the contract only.
3. `FheLookup` maps the roll to a packed outcome word through a select tree: item code, weight, value, and tier.
4. The encrypted weight is compared with the magnet capacity and the free cargo. The result is one of seven: Empty, Caught, Hazard, Almost, Heavy, Immovable, or Cargo Full.
5. Coins, cargo, and the cast record are updated with `FHE.select`, and the player's wallet is granted the result.
6. The client decrypts the record with the player's permit and plays the catch.

## Fairness

- Randomness comes only from `FHE.randEuint*` inside transactions. No block hashes, timestamps, or `prevrandao`.
- After the season, `revealRecords` makes every roll and result publicly decryptable. `verifyRecord` checks the KMS proof with `FHE.checkSignatures` and recomputes the result from the public table.
- `revealScores` and `publishScores` publish the final lifetime earnings only after the contract verifies the decryption proof.
- The owner can pause new actions and nothing else: no minting, no reading, no changing odds or prices. Finalize, sell, and reveal keep working while paused.

## Deployments (Ethereum Sepolia)

| Season                                     | Contract                                                                                                                        | Window                  |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Live (30 days, open to play)               | [`0x3bC724eFab80C13BeFDF5A425cA20c4d54B42350`](https://sepolia.etherscan.io/address/0x3bC724eFab80C13BeFDF5A425cA20c4d54B42350) | Until January 12, 2027  |
| Showcase (12 hours, finished and revealed) | [`0x88C6cE93D70F00baBbD23374E3572567cF7BB3B6`](https://sepolia.etherscan.io/address/0x88C6cE93D70F00baBbD23374E3572567cF7BB3B6) | Ended December 13, 2026 |

The client reads these addresses from [`packages/contracts/deployments/sepolia/`](packages/contracts/deployments/sepolia).

**Verify a cast yourself:** open the game with `?season=showcase`, open the Season panel, and choose "Verify a cast". Pick any revealed cast of any angler: the page decrypts its public values and checks them against the published tables, the same check `verifyRecord` runs on chain.

## Tests and Measurements

- **261 contract tests** on the FHEVM mock: every system, the full ACL matrix, constant work across all seven cast results, and exploit regressions.
- **HCU** per function in [`packages/contracts/HCU.md`](packages/contracts/HCU.md). The heaviest cast uses 41.8% of the per-transaction limit.
- **Gas** per function in [`packages/contracts/GAS.md`](packages/contracts/GAS.md).
- Client, game data, economy simulator, and tooling suites run on Vitest. CI runs lint, typecheck, build, and test on Windows and Ubuntu.

```powershell
pnpm --filter @deeppull/contracts test          # contract tests on the FHEVM mock
pnpm --filter @deeppull/contracts test:budget   # rewrites HCU.md and GAS.md
pnpm test                                       # every workspace
```

## Project Structure

```
deep-pull/
├── apps/
│   ├── web/              Game client: React + PlayCanvas + Rapier
│   └── backend/          Optional Supabase event index (ADR 0024)
├── packages/
│   ├── contracts/        DeepPullGame, logic libraries, tests, deployments
│   ├── game-data/        Items, lakes, odds, prices; codegen for Solidity tables
│   ├── fhe-client/       Zama SDK setup, typed bindings, season instances
│   ├── ui/               Shared React UI primitives
│   └── config/           Shared tsconfig, ESLint, Prettier, env loader
├── tools/
│   ├── economy-sim/      Progression simulator over game-data
│   ├── season-ops/       Season reveal and Sepolia smoke test
│   ├── asset-pipeline/   GLB compression, icons, audio normalization
│   └── demo-bot/         Scripted Sepolia player for demo wallets
├── assets-src/           Blender scripts and raw audio
└── docs/                 PRD, ADRs, runbooks, development guide
```

## Quick Start

### Prerequisites

- Node.js 24 (`.nvmrc`)
- pnpm 10.19.0 (pinned in `package.json`)

### Install, build, and test

```powershell
git clone this project
cd DeepPull-Magnet-Fishing-Game
pnpm install
Copy-Item .env.example .env
pnpm build
pnpm test
```

### Run locally

```powershell
pnpm dev:local    # Terminal 1: Hardhat node with a development season
pnpm dev          # Terminal 2: game client at http://localhost:5173
```

Click "Use the local test wallet", then "Start fishing". The local chain uses the cleartext FHEVM mock and encrypts nothing; the header says so.

### Play on Sepolia

Open [deeppull-six.vercel.app](https://deeppull-six.vercel.app), connect a wallet with Sepolia ETH, and register. One signature authorizes the session key, and one more signs the decryption permit.

Full setup, controls, deployment, and season operations: [docs/development.md](docs/development.md).

## Smart Contract API

Main functions of [`IDeepPullGame`](packages/contracts/contracts/interfaces/IDeepPullGame.sol):

| Function                                                         | Description                                                           |
| ---------------------------------------------------------------- | --------------------------------------------------------------------- |
| `register(sessionKey, sessionExpiry)`                            | Register the wallet, authorize a session key, and fund it for gas     |
| `travel(destination, vehicleClass)`                              | Set off for Town or a lake with an owned vehicle                      |
| `cast(cellIndex, toolClass, anchorCell)`                         | Cast at a cell; draws or reads its encrypted roll and writes a record |
| `openContainer(recordId)`                                        | Open a caught container; adds its encrypted content value             |
| `scan(centerCell)`                                               | Detector scan; signals decryptable by the scanning player only        |
| `useTreasureMap(cellIndex, anchorCell)`                          | Spend an encrypted treasure map on a cell of a private lake           |
| `sellCargo(vehicleClass)` / `sellItems(vehicleClass, recordIds)` | Sell in Town; coins grow with encrypted addition                      |
| `requestPurchase(sku, quantity)` / `finalizePurchase(...)`       | Blind purchase: encrypted balance check, KMS-verified yes or no       |
| `exhibit(recordId)` / `finalizeExhibit(...)`                     | Show a find in the public museum                                      |
| `claimMission(day, index)`                                       | Claim a daily mission reward                                          |
| `revealScores()` / `publishScores(...)`                          | Publish proof-verified final scores after the season                  |
| `revealRecords(player, fromRecord, count)` / `verifyRecord(...)` | Reveal and verify cast records after the season                       |

## Documentation

| Document                                                              | Description                                                     |
| --------------------------------------------------------------------- | --------------------------------------------------------------- |
| [Development guide](docs/development.md)                              | Setup, commands, local play, contracts, hosting, CI, operations |
| [Product requirements](docs/PRD.md)                                   | Scope, numbers, FHE design, ACL matrix, budgets                 |
| [Architecture decisions](docs/adr)                                    | One record per decision                                         |
| [Runbooks](docs/runbooks)                                             | Season deploy, reveal, Sepolia smoke test, demo wallets         |
| [HCU](packages/contracts/HCU.md) and [gas](packages/contracts/GAS.md) | Measured costs per function                                     |
| [Engineering rules](CLAUDE.md)                                        | How this repository is built                                    |

## Technology Stack

| Layer            | Technology                                                                 |
| ---------------- | -------------------------------------------------------------------------- |
| Smart contracts  | Solidity 0.8.27, `@fhevm/solidity` 0.13, OpenZeppelin `Ownable2Step`       |
| Contract tooling | Hardhat 3, `@fhevm/hardhat-plugin-v3`, Hardhat Ignition, viem, `node:test` |
| FHE runtime      | Zama FHEVM (cleartext mock locally, Sepolia testnet)                       |
| FHE client       | `@zama-fhe/sdk` and `@zama-fhe/react-sdk` 3.7                              |
| Frontend         | React 19, Vite, PlayCanvas 2.24, Rapier, Zustand, TanStack Query           |
| Wallet           | wagmi 3, viem 2, session key as a viem local account                       |
| Monorepo         | pnpm workspaces, Turborepo, TypeScript 5.9                                 |

## Windows Notes

- Enable long paths once, from an administrator shell: `git config --system core.longpaths true`.
- Line endings are LF everywhere (`.gitattributes`). Do not commit CRLF.
- The repository may live under a path with spaces. Scripts resolve paths with `node:path`, never by string concatenation.
