import { defineConfig } from 'vite';
// Relative base: CrazyGames serves the build from a sub-path, so every URL must be relative.
export default defineConfig({
  base: './',
  build: { outDir: 'dist', assetsInlineLimit: 0, target: 'es2019', sourcemap: false, emptyOutDir: true },
  server: { host: true, port: 5173 },
});
