import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import tailwind from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Leaves a compressed copy beside each program file. The server sends that one to browsers that accept it. */
const compressed: Plugin = {
  name: 'compressed', apply: 'build',
  writeBundle({ dir }, files) { for (const name of Object.keys(files)) if (/\.(js|css)$/.test(name)) writeFileSync(join(dir!, `${name}.gz`), gzipSync(readFileSync(join(dir!, name)), { level: 9 })); },
};

export default defineConfig({
  plugins: [react(), tailwind(), compressed],
  server: { port: 5173, proxy: { '/api': { target: 'http://127.0.0.1:4000' } } },
  build: { assetsInlineLimit: 0 },
});
