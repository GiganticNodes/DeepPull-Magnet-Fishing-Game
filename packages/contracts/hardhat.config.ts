import fhevmPlugin from '@fhevm/hardhat-plugin-v3';
import hardhatToolboxViemPlugin from '@nomicfoundation/hardhat-toolbox-viem';
import { configVariable, defineConfig } from 'hardhat/config';

/**
 * Hardhat 3 configuration, modeled on the official FHEVM Hardhat 3 example
 * (docs/adr/0001-hardhat-3-toolchain.md). Tests run on the in process FHEVM
 * mock. Secrets are configuration variables in the encrypted keystore:
 * `pnpm --filter @deeppull/contracts exec hardhat keystore set <NAME>`.
 */
export default defineConfig({
  plugins: [hardhatToolboxViemPlugin, fhevmPlugin],
  solidity: {
    version: '0.8.27',
    settings: {
      // FHEVM needs at least the cancun EVM version.
      evmVersion: 'cancun',
      optimizer: { enabled: true, runs: 800 },
    },
  },
  networks: {
    hardhatMainnet: {
      type: 'edr-simulated',
      chainType: 'l1',
    },
    localhost: {
      type: 'http',
      chainType: 'l1',
      chainId: 31337,
      url: 'http://127.0.0.1:8545',
    },
    sepolia: {
      type: 'http',
      chainType: 'l1',
      chainId: 11155111,
      url: configVariable('SEPOLIA_RPC_URL'),
      accounts: [configVariable('SEPOLIA_PRIVATE_KEY')],
    },
  },
});
