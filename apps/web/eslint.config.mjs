import config from '@deeppull/config/eslint/react';
import { defineConfig, globalIgnores } from 'eslint/config';

// `vendor/` holds third party builds as they were published (ADR 0010); they are not linted.
export default defineConfig(config, globalIgnores(['vendor/**']));
