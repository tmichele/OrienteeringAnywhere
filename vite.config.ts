import { defineConfig } from 'vite';

// base relativa: il build funziona anche da una sottocartella (es. GitHub Pages)
export default defineConfig({
  base: './',
  build: { chunkSizeWarningLimit: 1200 },
});
