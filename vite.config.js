// vite.config.js
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'

export default defineConfig(({ command, mode }) => ({
  // Public base path (your dashboard lives under /portal/)
  base: '/portal/',

  plugins: [
    react(),

    // Only run PWA plugin for build command, not for dev server
    command === 'build' &&
      VitePWA({
        // 🔹 Keep manifest/icons for "Add to Home Screen"
        // 🔹 Disable all offline caching and auto SW registration
        injectRegister: null, // ⛔ prevents automatic SW injection
        strategies: 'generateSW', // Use generateSW to avoid manifest injection
        registerType: 'prompt', // don't auto-update; no cache layer
        // Tell workbox to do nothing, as we are providing our own service worker
        workbox: { globPatterns: [] },
        includeAssets: [
          'favicon.ico',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
        ],

        manifest: {
          name: 'Chargerent Dashboard',
          short_name: 'Dashboard',
          description: 'Internal management dashboard for Chargerent',
          display: 'standalone',
          start_url: '/portal/index.html',
          scope: '/portal/',
          theme_color: '#ffffff',
          background_color: '#ffffff',
          icons: [
            {
              src: 'pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable any',
            },
          ],
        },
      }),
  ].filter(Boolean), // Filter out falsy values in case PWA is not used

  // ✅ Ensures correct folder output structure for Nginx alias /portal/
  build: {
    outDir: resolve(dirname(fileURLToPath(import.meta.url)), 'dist/portal'),
    emptyOutDir: true,
    assetsDir: 'assets',
    rollupOptions: {
      input: {
        portal: resolve(dirname(fileURLToPath(import.meta.url)), 'index.html'),
        salesLead: resolve(dirname(fileURLToPath(import.meta.url)), 'sales-lead.html'),
        partnerPassword: resolve(dirname(fileURLToPath(import.meta.url)), 'partner-password.html'),
      },
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (id.includes('/firebase/') || id.includes('/@firebase/')) return 'firebase-vendor'
          if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) return 'react-vendor'
          if (id.includes('/@tanstack/react-virtual/') || id.includes('/@tanstack/virtual-core/')) return 'virtualization-vendor'
          if (id.includes('/@heroicons/')) return 'icons-vendor'
          return undefined
        },
      },
    },
  },

  // ✅ Proxy setup for Node-RED APIs and WebSockets
  server: {
    watch: {
      ignored: ['**/dist/**', '**/.codex-tmp/**', '**/tmp/**'],
    },
    proxy: mode === 'yyz-enrollment' ? {
      '/portal/__yyz': {
        target: 'http://127.0.0.1:8765',
        changeOrigin: true,
        rewrite: requestPath => requestPath.replace(/^\/portal\/__yyz/, '/api'),
      },
    } : {
      '/__functions': {
        target: 'https://us-central1-node-red-alerts.cloudfunctions.net',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/__functions/, ''),
      },
      '/api': {
        target: 'https://chargerentstations.com',
        changeOrigin: true,
        secure: false,
      },
      '/ws': {
        target: 'wss://chargerentstations.com',
        ws: true,
        changeOrigin: true,
        secure: false,
      },
    },
  },
}))
