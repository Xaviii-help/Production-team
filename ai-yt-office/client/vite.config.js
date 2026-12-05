import { defineConfig } from 'vite';

// The office bridge runs on :3001. Proxy REST + WebSocket so the client also
// works when opened through a tunnel / remote host.
export default defineConfig({
  server: {
    port: 5173,
    host: true,
    fs: { allow: ['..'] }, // ../shared/hookMapper.js is shared with the server and the hook script
    proxy: {
      '/api': 'http://localhost:3001',
      '/ws': { target: 'ws://localhost:3001', ws: true },
    },
  },
});
