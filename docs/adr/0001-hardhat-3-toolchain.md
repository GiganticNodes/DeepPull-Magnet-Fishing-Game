# ADR 0001: Hardhat 3 toolchain for the contracts package

- **Status:** accepted
- **Date:** November 11, 2026
- **Decided by:** the developer, on the recommendation of the coding agent

## Context

`CLAUDE.md` section 3.2 originally pinned the contracts package to the official `zama-ai/fhevm-hardhat-template`: Hardhat 2, `@fhevm/hardhat-plugin`, `hardhat-deploy`, and typechain. The Zama agent skill (`zama-solidity`, Hardhat setup guide) names Hardhat 3 with `@fhevm/hardhat-plugin-v3` as the current path and calls the Hardhat 2 plugin the legacy path. `CLAUDE.md` section 17 says to stop and ask the developer when the two disagree.

Facts checked on npm and GitHub on November 11, 2026:

| Item                            | Hardhat 2 path                                                                              | Hardhat 3 path                                                |
| ------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Plugin                          | `@fhevm/hardhat-plugin` 0.4.2, published February 19, 2026                                  | `@fhevm/hardhat-plugin-v3` 0.13.1, published October 23, 2026 |
| Peer dependencies               | `hardhat ^2`, `@fhevm/solidity ^0.11.1`, `@zama-fhe/relayer-sdk 0.4.1` (deprecated), ethers | `hardhat ^3`, `viem ^2.55.19`, `@fhevm/sdk ^0.13.8`           |
| FHE library                     | `@fhevm/solidity` 0.11.x                                                                    | `@fhevm/solidity` 0.13.4                                      |
| Protocol version on the testnet | v0.13                                                                                       | v0.13                                                         |
| Official project to copy        | `zama-ai/fhevm-hardhat-template`, last change May 4, 2026                                   | `zama-ai/fhevm-mocks`, branch `release/0.13.x`, October 2026  |

## Decision

The contracts package uses Hardhat 3:

- `hardhat` 3.21.2, `@fhevm/hardhat-plugin-v3` 0.13.1, `@fhevm/solidity` 0.13.4, `@fhevm/sdk` 0.13.8
- `@nomicfoundation/hardhat-toolbox-viem` 5.0.7: viem, `node:test`, Hardhat Ignition, keystore, verify
- `viem` 2.55.19
- Solidity 0.8.27, EVM version cancun, optimizer on with 800 runs

The package is modeled on the official Hardhat 3 example in `zama-ai/fhevm-mocks` (folder `hardhat/v3/fhevm-hardhat-template`).

## Evidence

A spike on the Hardhat 3 mock, run on November 11, 2026 under pnpm's default isolated `node_modules`, with a contract that calls a deployed library holding a 48 entry select tree:

- Every FHE function the design uses exists in `@fhevm/solidity` 0.13.4: `randEuint8`, `randEuint16`, `select`, scalar `ge`, `le`, `eq`, `shr`, `and`, `rem`, `add`, `sub`, the `asEuintN` casts, `allowThis`, `allow`, `makePubliclyDecryptable`, `checkSignatures`, `toBytes32`.
- FHE operations run unchanged inside a deployed library reached through `delegatecall`. The calling contract owns the resulting handles and grants access to them.
- User decryption works for an account that was granted access and is refused for any other account, including the caller when no grant exists.
- `fhevm.helpers.decryptPublicBoolWithSignatures` returns the arguments for `FHE.checkSignatures`. The contract accepts the valid proof and reverts on a forged cleartext.
- `fhevm.computeTransactionHCU(txHash)` returns the total HCU and the deepest dependency chain of a transaction.
- `fhevm.cleartextDb` reads any cleartext in tests, which lets a test check a value that nobody may decrypt.

| Measured on the mock                                 | Gas       | HCU in total | HCU depth |
| ---------------------------------------------------- | --------- | ------------ | --------- |
| Random roll and lookup, 48 leaves stored once        | 6,451,459 | 5,193,000    | 408,000   |
| Random roll and lookup, 48 leaves encrypted per call | 9,100,330 | 5,194,536    | 408,000   |
| Storing 48 leaf handles                              | 5,312,408 | 1,536        | 32        |
| Purchase request (compare, subtract, select)         | 420,623   | 304,000      | 188,000   |
| Purchase finalization (proof check)                  | 274,022   | 0            | 0         |

## Consequences

- `hardhat-deploy` and typechain are not used. Deployment is a Hardhat Ignition module. Typed contract access comes from viem and the compiled artifacts.
- Tests use `node:test` and viem, as the official example does.
- Secrets are Hardhat configuration variables in the encrypted keystore: `SEPOLIA_RPC_URL`, `SEPOLIA_PRIVATE_KEY`, `ETHERSCAN_API_KEY`.
- The plugin's FHEVM helpers work on development networks only. Deployment to Sepolia works through Ignition. Sepolia smoke tests and bots send transactions with viem and decrypt through `@zama-fhe/sdk`.
- The select tree reads leaf handles that are stored once per lake zone. This answers validation item 4 of PRD section 21.
- Gas, not HCU, is the tight budget. A lookup alone costs about 6.5 million gas on the mock. Gas per function on Sepolia has to be measured early (validation item 2), because it decides how much Sepolia ETH a session key needs.
- `CLAUDE.md` sections 2.1, 2.2, 2.4, 2.5, 3.1, 3.2, 3.3, and 5 were updated to match.
