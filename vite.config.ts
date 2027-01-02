import { defineConfig } from 'vite';

export default defineConfig({
  base: '/underkeep/',
  root: '.',
  publicDir: 'public',
  server: {
    host: true,
    port: 5173,
  },
  build: {
    rollupOptions: { input: ["index.html", "game.html"] },
    target: 'chrome66',
    outDir: 'dist',
  },
});
