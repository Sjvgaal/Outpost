/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { explorerProxy } from './dev/explorer-proxy.ts';

// Cross-origin isolation: needed for SharedArrayBuffer (multi-threaded Stockfish WASM).
const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig(({ mode }) => ({
  // LICHESS_TOKEN comes from .env.local and is only used server-side by the dev proxy.
  plugins: [svelte(), explorerProxy(loadEnv(mode, process.cwd(), '').LICHESS_TOKEN)],
  server: { headers: isolationHeaders, host: true },
  preview: { headers: isolationHeaders, host: true },
  test: {
    include: ['tests/core/**/*.test.ts'],
    environment: 'node',
  },
}));
