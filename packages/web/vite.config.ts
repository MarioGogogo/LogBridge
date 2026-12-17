import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:9527',
      '/demo-backend': 'http://127.0.0.1:9527',
      '/ws': {
        target: 'ws://127.0.0.1:9527',
        ws: true
      }
    }
  }
});
