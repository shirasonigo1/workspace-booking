import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // One .env at the repo root for the whole workspace; only VITE_* values reach the browser.
  envDir: path.resolve(import.meta.dirname, '../..'),
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  server: {
    port: 5173,
    // Same-origin /api in development, mirroring the Vercel rewrite in production (ADR-0016).
    // The smoke test points it at its own API with WB_API_PROXY.
    proxy: { '/api': process.env.WB_API_PROXY ?? 'http://localhost:3000' },
  },
});
