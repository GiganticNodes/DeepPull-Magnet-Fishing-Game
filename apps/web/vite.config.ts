/// <reference types="vitest/config" />
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { findRepoRoot, serverSecretValues } from '@deeppull/config/env';
import react from '@vitejs/plugin-react';
import { defineConfig, resolveEnvPrefix, type Plugin } from 'vite';

import {
  clientNamesProblem,
  clientPrefixProblem,
  leakedSecretNames,
  viteEnvFileNames,
} from './src/lib/client-env-guard.ts';
import {
  CLEAR_HTTP_CACHE_PATH,
  devCacheControl,
  isDependencyCachePath,
} from './src/lib/dev-http-cache.ts';
import { SETTLED_WATCH, isClientSource, readSettled } from './src/lib/settled-read.ts';
import { isWorkspaceBuildFile } from './src/lib/workspace-build-reload.ts';
import { devOnlyMarkersIn } from './src/systems/dev-debug/production-guard.ts';
import hosting from './vercel.json' with { type: 'json' };

/**
 * The folder of the single `.env` of the repository (docs/adr/0012-single-root-env.md): the
 * repository root, found by walking up to `pnpm-workspace.yaml`. A host that builds this folder
 * alone (no workspace file above it) falls back to this folder and its own environment.
 */
const CONFIG_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const ENV_DIRECTORY = findRepoRoot(CONFIG_DIRECTORY) ?? CONFIG_DIRECTORY;

/**
 * The folder of the build that holds only content-hashed files: scripts, styles, the Zama SDK
 * worker, and its WASM chunks. The host caches it for a year (`vercel.json`). It is not Vite's
 * default `assets`, because the asset pipeline writes models and audio without a content hash
 * to `public/assets`, and those must not be cached as if they could never change.
 */
const HASHED_ASSETS_DIRECTORY = 'immutable';

if (!hosting.headers.some((rule) => rule.source === `/${HASHED_ASSETS_DIRECTORY}/(.*)`)) {
  throw new Error(`vercel.json has no cache rule for /${HASHED_ASSETS_DIRECTORY}/.`);
}

/**
 * Turns a header `source` of `vercel.json` into a regular expression. Only literal paths and the
 * `(.*)` wildcard are supported. Any other pattern fails the config, so that `vite preview` never
 * silently sends other headers than the host.
 */
function sourcePattern(source: string): RegExp {
  const literals = source.split('(.*)');
  if (literals.some((literal) => /[()[\]{}:*+?!]/.test(literal))) {
    throw new Error(`vite preview cannot match the vercel.json header source ${source}.`);
  }
  const escaped = literals.map((literal) => literal.replace(/[.\\^$|]/g, '\\$&'));
  return new RegExp(`^${escaped.join('.*')}$`);
}

/**
 * Sends the response headers of `vercel.json` from `vite preview`, so that a local check of the
 * production build sees what the host sends. The dev server sends none of them: the Zama SDK
 * needs no response header (docs/adr/0002-hosting.md), and the frame policy would stop editor
 * previews that show the dev server in a frame.
 */
function hostingHeaders(): Plugin {
  const rules = hosting.headers.map(({ source, headers }) => ({
    path: sourcePattern(source),
    headers,
  }));
  return {
    name: 'deeppull:hosting-headers',
    configurePreviewServer(server) {
      server.middlewares.use((request, response, next) => {
        const { pathname } = new URL(request.url ?? '/', 'http://preview.invalid');
        for (const rule of rules) {
          if (!rule.path.test(pathname)) continue;
          for (const header of rule.headers) response.setHeader(header.key, header.value);
        }
        next();
      });
    },
  };
}

/**
 * The site path of the Basis Universal transcoder that PlayCanvas's Basis workers load to decode
 * the KTX2 textures of the models (`src/engine/assets/decoders.ts`, `BASIS_FOLDER` in
 * `src/engine/assets/decoder-urls.ts`; ADR 0010).
 */
const BASIS_PATH = '/basis/';
const BASIS_FILES: Readonly<Record<string, string>> = {
  'basis_transcoder.js': 'text/javascript',
  'basis_transcoder.wasm': 'application/wasm',
  // Apache 2.0 asks for the license with every copy that is passed on.
  'LICENSE.txt': 'text/plain; charset=utf-8',
};

/**
 * The vendored Basis Universal transcoder (Binomial's WebAssembly build, Apache 2.0; source and
 * hashes in `assets-src/licenses/basis-universal-transcoder.md`, ADR 0010). PlayCanvas ships no
 * transcoder of its own; its Basis worker calls the `BASIS` module and `KTX2File` API of this
 * build. It lives in `vendor/`, not in `public/`, because the models in `public/` come from the
 * asset pipeline.
 */
const BASIS_DIRECTORY = path.join(CONFIG_DIRECTORY, 'vendor', 'basis');

/**
 * Serves the transcoder at `/basis/`: from `vendor/basis` in the dev server, and as files of the
 * build (so `vite preview` and the host serve them like anything in `public`).
 */
function basisTranscoder(): Plugin {
  const directory = BASIS_DIRECTORY;
  const read = (name: string): Buffer => readFileSync(path.join(directory, name));
  return {
    name: 'deeppull:basis-transcoder',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const { pathname } = new URL(request.url ?? '/', 'http://dev.invalid');
        const name = pathname.startsWith(BASIS_PATH) ? pathname.slice(BASIS_PATH.length) : '';
        const type = Object.hasOwn(BASIS_FILES, name) ? BASIS_FILES[name] : undefined;
        if (type === undefined) {
          next();
          return;
        }
        response.setHeader('Content-Type', type);
        response.end(read(name));
      });
    },
    generateBundle() {
      for (const name of Object.keys(BASIS_FILES)) {
        this.emitFile({
          type: 'asset',
          fileName: `${BASIS_PATH.slice(1)}${name}`,
          source: read(name),
        });
      }
    },
  };
}

/**
 * Keeps the browser from running files of an earlier dev server session. Vite serves each
 * pre-bundled dependency as `immutable` for a year at a `?v=` address that can stay the same from
 * one optimize run to the next, while the file's own imports of shared chunks carry a `?v=` of
 * the run. A browser that cached such a file then asks for a chunk version the new session
 * refuses (504 "Outdated Optimize Dep": the game never starts) or serves a second time (two
 * copies of React: the game crashes), and a normal reload keeps the cached file. Here every
 * pre-bundled file is sent `no-cache` instead: the browser checks its ETag on each load (a 304
 * when unchanged). The development server also answers CLEAR_HTTP_CACHE_PATH with
 * `Clear-Site-Data: "cache"`, so the boot guard can clear files cached by older sessions.
 */
function devHttpCache(): Plugin {
  return {
    name: 'deeppull:dev-http-cache',
    apply: 'serve',
    configureServer(server) {
      const { root, cacheDir } = server.config;
      server.middlewares.use((request, response, next) => {
        const url = new URL(request.url ?? '/', 'http://dev.invalid');
        if (url.pathname === CLEAR_HTTP_CACHE_PATH) {
          response.statusCode = 204;
          response.setHeader('Cache-Control', 'no-store');
          response.setHeader('Clear-Site-Data', '"cache"');
          response.end();
          return;
        }
        let pathname = url.pathname;
        try {
          pathname = decodeURIComponent(pathname);
        } catch {
          // A malformed address is not a dependency file: Vite answers it.
        }
        if (isDependencyCachePath(pathname, root, cacheDir)) {
          const setHeader = response.setHeader.bind(response);
          response.setHeader = (name, value) =>
            setHeader(
              name,
              name.toLowerCase() === 'cache-control' ? devCacheControl(String(value), true) : value,
            );
        }
        next();
      });
    },
  };
}

/**
 * Reloads the page when the build of a workspace package changes (`pnpm dev:local` rebuilds
 * `@deeppull/fhe-client` with the new season address after every deploy), instead of a hot update
 * that would keep the season of the old build in React state (`src/lib/workspace-build-reload.ts`).
 * Only files the page has loaded count.
 */
function reloadOnWorkspaceBuild(repositoryRoot: string): Plugin {
  return {
    name: 'deeppull:reload-on-workspace-build',
    apply: 'serve',
    hotUpdate({ file, modules }) {
      if (this.environment.name !== 'client') return undefined;
      if (modules.length === 0 || !isWorkspaceBuildFile(file, repositoryRoot)) return undefined;
      this.environment.hot.send({ type: 'full-reload', path: '*' });
      return [];
    },
  };
}

/**
 * Never compiles a client source file read in the middle of a save (bug 149): a file read empty
 * is read again until its text arrives (`src/lib/settled-read.ts`). Without it the dev server
 * cached an empty module for hours and the 3D world failed to load on every page load.
 */
function settledSourceRead(sourceRoot: string): Plugin {
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  return {
    name: 'deeppull:settled-source-read',
    apply: 'serve',
    enforce: 'pre',
    async load(id) {
      if (!isClientSource(id, sourceRoot)) return null;
      const text = await readSettled({ read: () => readFile(id, 'utf8'), wait }).catch(
        () => undefined,
      );
      // Undefined: the file had text at once, and Vite loads it as usual.
      return text === undefined || text === '' ? null : text;
    },
  };
}

/**
 * Fails a production build that still holds the development debug API (`window.__deepPullDebug`,
 * `src/systems/dev-debug/production-guard.ts`): it must stay in development builds only.
 */
function noDevDebug(): Plugin {
  let production = false;
  return {
    name: 'deeppull:no-dev-debug',
    apply: 'build',
    configResolved(config) {
      production = config.isProduction;
    },
    generateBundle(_options, bundle) {
      if (!production) return;
      for (const file of Object.values(bundle)) {
        if (file.type !== 'chunk') continue;
        const found = devOnlyMarkersIn(file.code);
        if (found.length > 0) {
          this.error(`${file.fileName} holds the development debug API (${found.join(', ')}).`);
        }
      }
    },
  };
}

/**
 * Keeps the secrets of the root `.env` (the ElevenLabs key, the bot wallet keys) out of the game
 * client (`src/lib/client-env-guard.ts`). Every server and build stops when Vite would expose more
 * than `VITE_` variables or when a client variable is named like a secret, and a build fails when
 * any emitted file holds the value of a secret from the `.env` files Vite read. Errors name the
 * variable, never its value.
 */
function clientEnvGuard(envDirectory: string): Plugin {
  let secrets: readonly { name: string; value: string }[] = [];
  return {
    name: 'deeppull:client-env-guard',
    configResolved(config) {
      const { envPrefix } = config;
      const prefixes = resolveEnvPrefix(envPrefix === undefined ? {} : { envPrefix });
      const problem = clientPrefixProblem(prefixes) ?? clientNamesProblem(Object.keys(config.env));
      if (problem !== undefined) throw new Error(problem);
      secrets = viteEnvFileNames(config.mode)
        .map((name) => path.join(envDirectory, name))
        .filter((file) => existsSync(file))
        .flatMap((file) => serverSecretValues(readFileSync(file, 'utf8')));
    },
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        const text =
          file.type === 'chunk'
            ? file.code
            : typeof file.source === 'string'
              ? file.source
              : Buffer.from(file.source).toString('latin1');
        const leaked = leakedSecretNames(text, secrets);
        if (leaked.length > 0) {
          this.error(
            `${file.fileName} holds the value of ${leaked.join(', ')} from the root .env.`,
          );
        }
      }
    },
  };
}

export default defineConfig({
  envDir: ENV_DIRECTORY,
  // Not Vite's default `node_modules/.vite`: browsers kept the dependency files served from there
  // as `immutable` for a year before `devHttpCache`, and those copies break a later session. A
  // new folder gives every dependency file a new address, so no such copy is ever asked for.
  cacheDir: 'node_modules/.vite-deeppull',
  plugins: [
    react(),
    hostingHeaders(),
    basisTranscoder(),
    devHttpCache(),
    settledSourceRead(path.join(CONFIG_DIRECTORY, 'src')),
    reloadOnWorkspaceBuild(ENV_DIRECTORY),
    noDevDebug(),
    clientEnvGuard(ENV_DIRECTORY),
  ],
  server: {
    // A change is reported once the file's size held still, never for the empty file of a
    // save in progress (bug 149, `src/lib/settled-read.ts`).
    watch: { awaitWriteFinish: SETTLED_WATCH },
  },
  build: {
    assetsDir: HASHED_ASSETS_DIRECTORY,
  },
  test: {
    environment: 'happy-dom',
    // `api-tests/` tests the Vercel Functions of `api/`, where a test file would become a function.
    include: ['src/**/*.test.{ts,tsx}', 'api-tests/**/*.test.ts'],
  },
});
