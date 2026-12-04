/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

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
};

/**
 * Serves the Basis transcoder that ships with the installed `three` package at `/basis/`: from
 * the package in the dev server, and as files of the build (so `vite preview` and the host
 * serve them like anything in `public`). Nothing is copied into the repository. PlayCanvas ships
 * no transcoder of its own; three's build exposes the same `BASIS` module and `KTX2File` API
 * that PlayCanvas's Basis worker calls (ADR 0010). When three leaves the dependencies, the
 * transcoder must come from another installed package (see the ADR).
 */
function basisTranscoder(): Plugin {
  const directory = path.dirname(
    createRequire(import.meta.url).resolve('three/examples/jsm/libs/basis/basis_transcoder.js'),
  );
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

export default defineConfig({
  plugins: [react(), hostingHeaders(), basisTranscoder()],
  build: {
    assetsDir: HASHED_ASSETS_DIRECTORY,
  },
  test: {
    environment: 'happy-dom',
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
