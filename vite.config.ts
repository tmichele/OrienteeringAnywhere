import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';

const EZ = fileURLToPath(new URL('./node_modules/@dgreenheck/ez-tree/src/lib', import.meta.url));

/**
 * ez-tree carica all'avvio tutte le sue texture (quasi 3 MB). Al gioco serve solo la geometria
 * degli alberi: il modulo delle texture viene sostituito con uno vuoto, e le poche texture usate
 * le carica vegetation.ts.
 */
function ezTreeNoTextures(): Plugin {
  const stub = '\0ez-tree-textures';
  return {
    name: 'ez-tree-no-textures',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === './textures' && importer?.replace(/\\/g, '/').includes('/ez-tree/src/lib/')) return stub;
      return null;
    },
    load(id) {
      if (id === stub) return 'export const getBarkTexture = () => null;\nexport const getLeafTexture = () => null;\n';
      return null;
    },
  };
}

// base relativa: il build funziona anche da una sottocartella (es. GitHub Pages)
export default defineConfig({
  base: './',
  resolve: { alias: { 'ez-tree-src': EZ } },
  plugins: [ezTreeNoTextures()],
  build: { chunkSizeWarningLimit: 1600 },
  // i sorgenti di ez-tree importano senza estensione: li trasforma vite anche nei test
  test: { server: { deps: { inline: [/ez-tree/] } } },
});
