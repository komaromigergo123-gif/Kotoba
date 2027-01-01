import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  // The furigana analyzer worker (D22) imports its WebAssembly glue as a module.
  worker: { format: 'es' },
  // The content security policy allows fonts from this origin only, never inlined ones.
  build: {
    assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: [
        'favicon.svg',
        'favicon-32.png',
        'icon.svg',
        'icon-192.png',
        'icon-512.png',
        'icon-maskable-192.png',
        'icon-maskable-512.png',
        'apple-touch-icon.png',
        'startup.js',
        'recover.html',
      ],
      manifest: {
        name: 'Kotoba',
        short_name: 'Kotoba',
        description: 'Japanese vocabulary practice',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#101016',
        theme_color: '#101016',
        icons: [
          { src: 'icon-192.png?v=0.5.2', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png?v=0.5.2', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: 'icon-maskable-192.png?v=0.5.2',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: 'icon-maskable-512.png?v=0.5.2',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Manifest URL changes refresh Android launcher metadata; the same assets
        // must also remain available from the precache when offline.
        ignoreURLParametersMatching: [/^utm_/, /^fbclid$/, /^v$/],
        globPatterns: ['**/*.{js,css,html,svg,png,woff,woff2}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        // Typefaces belong to designs not everyone chooses, and the Japanese ones are hundreds of
        // small files of which a page needs a few. Each is kept after its first use instead of
        // downloaded with the application.
        globIgnores: [
          '**/*.woff2',
          '**/{dm-sans,plex-mono,source-serif,space-grotesk,gothic,mincho,klee}-*.css',
        ],
        runtimeCaching: [
          // Public JMdict partitions only, fetched on demand. No search terms in URLs.
          {
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin && /\/jmdict\/\d{4}-\d{2}-\d{2}\/\d+\.json$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'kotoba-jmdict',
              expiration: { maxEntries: 64 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin &&
              /\/assets\/([^/]+\.woff2|(dm-sans|plex-mono|source-serif|space-grotesk|gothic|mincho|klee)-[^/]+\.css)$/.test(
                url.pathname,
              ),
            handler: 'CacheFirst',
            options: {
              cacheName: 'kotoba-fonts',
              expiration: { maxEntries: 500 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/\/recover\.html$/],
        cleanupOutdatedCaches: true,
        // No other runtime caching: never account responses, learning snapshots or credentials.
      },
    }),
  ],
  test: { environment: 'node', include: ['src/**/*.test.ts'], setupFiles: ['./src/test-setup.ts'] },
});
