import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    target: 'es2020',
    minify: 'esbuild',
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-dom/client'],
          icons: ['lucide-react'],
        },
      },
    },
  },
  server: {
    port: 5173,
    watch: {
      ignored: ['**/server/**', '**/scripts/**'],
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3040',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://127.0.0.1:3040',
        changeOrigin: true,
      },
      '/sitemap.xml': {
        target: 'http://127.0.0.1:3040',
        changeOrigin: true,
      },
      '/robots.txt': {
        target: 'http://127.0.0.1:3040',
        changeOrigin: true,
      },
    },
  },
});
