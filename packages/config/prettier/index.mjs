// The plugin publishes its plugin object as the default export only (`export default
// { languages, parsers, printers, options, defaultOptions }`). A namespace import would hand
// Prettier `{ default }`, which it accepts silently without registering the Solidity parser.
import solidityPlugin from 'prettier-plugin-solidity';

/** @type {import('prettier').Config} */
export default {
  printWidth: 100,
  singleQuote: true,
  trailingComma: 'all',
  endOfLine: 'lf',
  plugins: [solidityPlugin],
  overrides: [
    {
      files: '*.sol',
      options: {
        parser: 'slang',
        // Keep in step with `solidity.version` in packages/contracts/hardhat.config.ts.
        compiler: '0.8.27',
        printWidth: 120,
        tabWidth: 4,
        singleQuote: false,
      },
    },
  ],
};
