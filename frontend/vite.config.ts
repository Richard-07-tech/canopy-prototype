import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  root: 'frontend',
  envDir: '.',
  server: {
    port: 5173,
    proxy: {
      '/health': { target: 'http://127.0.0.1:8001', changeOrigin: true },
      '/agb': { target: 'http://127.0.0.1:8001', changeOrigin: true },
      '/states': { target: 'http://127.0.0.1:8001', changeOrigin: true },
      '/coverage': { target: 'http://127.0.0.1:8001', changeOrigin: true },
      '/tiles': { target: 'http://127.0.0.1:8001', changeOrigin: true },
      '/meta': { target: 'http://127.0.0.1:8001', changeOrigin: true },
      '/regions': { target: 'http://127.0.0.1:8001', changeOrigin: true },
      '/stats': { target: 'http://127.0.0.1:8001', changeOrigin: true },
    },
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
  },
  plugins: [
    react(),
    tailwindcss(),
  ],
})
