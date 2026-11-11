# Deep Pull

Deep Pull (working title) is a confidential 3D magnet fishing game that runs in the browser. Players drive around a small region with four lakes, throw magnets into the water, and pull up whatever iron or steel hides on the lakebed: junk, antiques, sunken vehicles, safes, and treasure chests.

The lakebed is confidential. Every cell, every catch, every container roll, every detector signal, and every coin balance is encrypted with fully homomorphic encryption (FHE) on the Zama Protocol. Players only learn what their own actions earn them, and the game would break if this state were public.

Deep Pull is built for the Zama Developer Program Mainnet Season 5 (Confidential Gaming) and runs on Ethereum Sepolia.

- Product requirements: [docs/PRD.md](docs/PRD.md)
- Engineering rules for contributors and coding agents: [CLAUDE.md](CLAUDE.md)
- Implementation plans: [docs/superpowers/plans](docs/superpowers/plans)
- Third party assets and licenses: [CREDITS.md](CREDITS.md)

## Requirements

- Node.js 24 (see `.nvmrc`). On Windows use `nvm-windows` or `fnm`.
- pnpm 10.19.0, the version pinned in the `packageManager` field of `package.json`.
- Git with long paths enabled on Windows (see Windows notes).

## Setup

Run everything from the repository root. The commands work in PowerShell and in POSIX shells.

```powershell
pnpm install
pnpm build
pnpm test
```

## Commands

| Command          | What it does                                                |
| ---------------- | ----------------------------------------------------------- |
| `pnpm build`     | Builds every workspace in dependency order (Turborepo)      |
| `pnpm test`      | Runs every workspace test suite                             |
| `pnpm lint`      | ESLint per workspace, Prettier check, repository text check |
| `pnpm typecheck` | TypeScript without emit for every workspace                 |
| `pnpm format`    | Formats the repository with Prettier                        |

## Repository layout

This is a pnpm workspace monorepo orchestrated by Turborepo. The full target layout is described in `CLAUDE.md` section 2; workspaces are added as the plans in `docs/superpowers/plans` are carried out.

| Workspace         | Package            | Purpose                                                                       |
| ----------------- | ------------------ | ----------------------------------------------------------------------------- |
| `packages/config` | `@deeppull/config` | Shared TypeScript, ESLint, and Prettier presets and the repository text check |

## Dependency policy

- Every dependency is pinned to an exact version and `pnpm-lock.yaml` is committed.
- pnpm does not resolve versions that were published less than seven days ago (`minimumReleaseAge` in `pnpm-workspace.yaml`).
- Dependency lifecycle scripts are disabled. Do not allow a build script without reviewing the package first.

## Windows notes

- Enable long paths once, from an administrator shell: `git config --system core.longpaths true`.
- Line endings are LF everywhere (`.gitattributes`). Do not commit CRLF.
- The repository may live under a path that contains spaces. Scripts resolve paths with `node:path` and `fileURLToPath`, never with string concatenation.
