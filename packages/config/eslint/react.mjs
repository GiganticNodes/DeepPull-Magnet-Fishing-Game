import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

import base from './base.mjs';

/**
 * ESLint flat config for the React workspaces: the shared config, browser
 * globals, and the two rules of hooks. A broken dependency list is an error,
 * because a stale closure over chain state shows a value that is no longer true.
 */
export default defineConfig(base, {
  files: ['**/*.{ts,tsx}'],
  plugins: { 'react-hooks': reactHooks },
  languageOptions: { globals: { ...globals.browser, ...globals.node } },
  rules: {
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'error',
  },
});
