import * as solidityPlugin from 'prettier-plugin-solidity';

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
      options: { printWidth: 120, tabWidth: 4, singleQuote: false },
    },
  ],
};
