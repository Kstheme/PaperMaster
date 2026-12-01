import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const here = path => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: here('./site/'),
  base: './',
  publicDir: false,
  build: {
    // GitHub Pages serves docs/ directly. Preserve its images and documentation.
    outDir: here('./docs/'),
    emptyOutDir: false,
    license: { fileName: 'home-assets/licenses.md' },
    rollupOptions: {
      output: {
        entryFileNames: 'home-assets/home.js',
        assetFileNames: 'home-assets/[name][extname]',
      },
    },
  },
});
