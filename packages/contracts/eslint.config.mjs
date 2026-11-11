import base from '@deeppull/config/eslint';
import { defineConfig, globalIgnores } from 'eslint/config';

export default defineConfig(globalIgnores(['artifacts/**', 'cache/**']), base);
