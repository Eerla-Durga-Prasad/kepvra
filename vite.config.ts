import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['kepvra-icon.svg'],
      manifest: {
        name: 'KEPVRA — Simplify Home. Organize Life.',
        short_name: 'KEPVRA',
        description: 'Offline-first household grocery and meal planner',
        theme_color: '#FAF7F2',
        background_color: '#FAF7F2',
        display: 'standalone',
        icons: [
          {
            src: 'kepvra-icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,woff2}']
      }
    })
  ],
  server: {
    port: 5173,
    host: true
  }
});
