import { defineConfig } from 'vite';

// base './' => funciona en GitHub Pages bajo /<repo>/ y en local sin cambios.
export default defineConfig({
  base: './',
  build: { outDir: 'dist', assetsInlineLimit: 0 },
});
