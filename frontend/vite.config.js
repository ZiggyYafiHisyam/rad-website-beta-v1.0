import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/* Local dev: the API runs from ../backend (npm run dev there, port 3001) and
   Vite proxies /api to it, so the browser sees one origin.
   Production: Vercel serves the static build; the app calls the Railway API
   at VITE_API_URL (see .env.example). Unknown URLs are redirected inside the
   app by src/routes.js — there is no server-side router to keep in sync. */
const API_TARGET = process.env.VITE_API_TARGET || 'http://localhost:3001';

export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': { target: API_TARGET, changeOrigin: true } } },
  preview: { proxy: { '/api': { target: API_TARGET, changeOrigin: true } } },
  /* Compile down so older phone browsers (e.g. an old Android Chrome) can run it */
  build: { target: ['es2018', 'chrome70', 'safari12', 'firefox68'] },
});
