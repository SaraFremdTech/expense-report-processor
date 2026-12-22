import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The browser always calls /api on the address of the page. nginx.conf does the same in Docker.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true, // S3 accepts uploads only from this address
    proxy: { '/api': { target: 'http://localhost:3000', rewrite: (path) => path.replace(/^\/api/, '') } },
  },
});
