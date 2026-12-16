import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths, so the build works at any address: GitHub Pages serves it from /Beachball/.
  base: './',
  build: {
    // three.js is most of the download. In its own file the browser keeps it when only the game changes.
    rollupOptions: { output: { manualChunks: { three: ['three'] } } },
  },
});
