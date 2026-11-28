/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { VitePWA } from 'vite-plugin-pwa';
import { explorerProxy } from './dev/explorer-proxy.ts';

// Cross-origin isolation: needed for SharedArrayBuffer (multi-threaded Stockfish WASM).
const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  // With BACKEND_URL (e.g. http://localhost:8000) all /api calls go to the FastAPI backend,
  // which then also serves the explorer. Without it the app runs local-only, and the explorer
  // goes through a small dev proxy using LICHESS_TOKEN from .env.local (never sent to the browser).
  const backend = env.BACKEND_URL;
  return {
    plugins: [
      svelte(),
      ...(backend ? [] : [explorerProxy(env.LICHESS_TOKEN)]),
      // Installable app (iPad home screen) with an offline app shell, Stockfish included.
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icons/apple-touch-icon.png'],
        manifest: {
          name: 'chessrep',
          short_name: 'chessrep',
          description: 'Opening repertoire with playable boards and notes',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          orientation: 'any',
          theme_color: '#2f6f4f',
          background_color: '#16181c',
          icons: [
            { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,png,svg,wasm}'],
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
          navigateFallback: '/index.html',
          // Never answer the API (sync, login, explorer) from the cache.
          navigateFallbackDenylist: [/^\/api\//],
        },
      }),
    ],
    server: {
      headers: isolationHeaders,
      host: true,
      ...(backend ? { proxy: { '/api': { target: backend, changeOrigin: false } } } : {}),
    },
    preview: { headers: isolationHeaders, host: true },
    test: {
      include: ['tests/core/**/*.test.ts'],
      environment: 'node',
    },
  };
});
