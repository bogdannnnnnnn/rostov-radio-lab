import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: process.env.SITE_BASE || '/rostov-radio-lab/',
  plugins: [react()],
  build: {target: 'es2022', sourcemap: false},
});
