/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      pwaAssets: { config: true },
      manifest: {
        name: '討債集團',
        short_name: '討債集團',
        description: '朋友出遊、聚會的記帳與分帳工具',
        lang: 'zh-TW',
        start_url: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#f4f3ef',
        theme_color: '#f4f3ef',
      },
      workbox: {
        navigateFallback: '/index.html',
        globPatterns: ['**/*.{js,css,html,svg,png,ico}'],
      },
    }),
  ],
  test: {
    include: ['src/**/*.test.ts'],
  },
})
