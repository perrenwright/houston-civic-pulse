import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Relative base ensures static deploys work on both Vercel root and GitHub Pages subpaths
  base: './',
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
