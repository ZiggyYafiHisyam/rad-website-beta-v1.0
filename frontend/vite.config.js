import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/* Local dev: the API runs from ../backend (npm run dev there, port 3001) and
   Vite proxies /api to it, so the browser sees one origin.
   Production: Vercel serves the static build and runs the API as a function
   under /api on the same domain (see /vercel.json, /api/index.mjs). Unknown
   URLs are redirected inside the app by src/routes.js. */
const API_TARGET = process.env.VITE_API_TARGET || 'http://localhost:3001';

export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': { target: API_TARGET, changeOrigin: true } } },
  preview: { proxy: { '/api': { target: API_TARGET, changeOrigin: true } } },
  /* Compile down so older phone browsers (e.g. an old Android Chrome) can run it */
  build: { target: ['es2018', 'chrome70', 'safari12', 'firefox68'] },
});
