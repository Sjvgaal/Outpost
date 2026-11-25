/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// Cross-origin isolation: needed for SharedArrayBuffer (multi-threaded Stockfish WASM).
const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  plugins: [svelte()],
  server: { headers: isolationHeaders, host: true },
  preview: { headers: isolationHeaders, host: true },
  test: {
    include: ['tests/core/**/*.test.ts'],
    environment: 'node',
  },
});
