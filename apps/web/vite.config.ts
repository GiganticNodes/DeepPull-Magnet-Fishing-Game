/// <reference types="vitest/config" />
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

export default defineConfig({
  plugins: [react(), hostingHeaders()],
  build: {
    assetsDir: HASHED_ASSETS_DIRECTORY,
  },
  test: {
    environment: 'happy-dom',
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
