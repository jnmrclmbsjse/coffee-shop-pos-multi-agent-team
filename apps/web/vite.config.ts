/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    include: ['@coffee-shop/shared'],
  },
  server: {
    port: 5173,
  },
  test: {
    // Off by default, which would hand styles.test.ts empty stylesheets.
    css: { include: [/(styles|tokens|page|reporting|journal)\.css/] },
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
  },
});
