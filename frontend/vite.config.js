import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Le chiamate a /api vengono girate al backend: niente problemi di CORS in sviluppo.
    proxy: { '/api': 'http://localhost:3001' },
  },
});
