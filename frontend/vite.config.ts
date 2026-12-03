import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// Vite runs the React dev server at 5173 and proxies /api requests to the local backend at 3000.
export default defineConfig({ plugins: [react()], server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:3000' } } });
