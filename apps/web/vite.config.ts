/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

import { devOnlyMarkersIn } from './src/systems/dev-debug/production-guard.ts';
import hosting from './vercel.json' with { type: 'json' };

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
const BASIS_DIRECTORY = path.join(path.dirname(fileURLToPath(import.meta.url)), 'vendor', 'basis');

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

export default defineConfig({
  plugins: [react(), hostingHeaders(), basisTranscoder(), noDevDebug()],
  build: {
    assetsDir: HASHED_ASSETS_DIRECTORY,
  },
  test: {
    environment: 'happy-dom',
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
