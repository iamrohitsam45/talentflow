import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { visualizer } from 'rollup-plugin-visualizer';
import { defineConfig } from 'vite';

const api = process.env.API_PROXY_TARGET ?? 'http://localhost:4000';
const port = Number(process.env.WEB_PORT ?? 5173);
export default defineConfig({
  envDir: '../../',
  plugins: [
    react(),
    tailwindcss(),
    ...(process.env.ANALYZE ? [visualizer({ filename: 'stats.html', gzipSize: true })] : []),
  ],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { port, strictPort: true, proxy: { '/api': api, '/socket.io': { target: api, ws: true } } },
  preview: { port, strictPort: true, proxy: { '/api': api, '/socket.io': { target: api, ws: true } } },
  build: { target: 'es2022', sourcemap: 'hidden' },
});
