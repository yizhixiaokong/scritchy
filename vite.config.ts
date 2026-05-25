import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  base: '/scritchy/',
  plugins: [react()],
  server: {
    port: 4321,
  },
  preview: {
    port: 4322,
  },
})
