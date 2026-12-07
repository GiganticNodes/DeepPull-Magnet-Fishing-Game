import assert from 'node:assert/strict';
import test from 'node:test';

import preset from '../prettier/index.mjs';

test('loads the Solidity plugin object, not its module namespace', () => {
  // A namespace import hands Prettier `{ default }`: it is accepted without a word, registers no
  // parser, and every `.sol` file is then skipped by `prettier --check`.
  const solidity = preset.plugins.find((plugin) =>
    plugin.languages?.some((language) => language.name === 'Solidity'),
  );
  assert.ok(solidity, 'no plugin registers the Solidity language');
  assert.equal(typeof solidity.parsers?.slang?.parse, 'function');
  assert.ok(solidity.languages.some((language) => language.extensions?.includes('.sol')));
});

test('formats Solidity with the slang parser for the project compiler', () => {
  const override = preset.overrides.find((entry) => entry.files === '*.sol');
  assert.ok(override, 'no override for .sol files');
  assert.equal(override.options.parser, 'slang');
  assert.equal(override.options.compiler, '0.8.27');
  assert.equal(override.options.printWidth, 120);
  assert.equal(override.options.tabWidth, 4);
});
