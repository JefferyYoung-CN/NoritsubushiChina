import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

const appFile = (name: string) => fileURLToPath(new URL(`../../packages/application/${name}`, import.meta.url));

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@noritsubushi/application/coordinate-table': appFile('coordinate-table.mjs'),
      '@noritsubushi/application/section-geometry': appFile('section-geometry.mjs'),
      '@noritsubushi/application/development-input': appFile('development-input.mjs'),
      '@noritsubushi/application/reduced-input': appFile('reduced-input.mjs'),
    },
  },
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.ts'],
    passWithNoTests: false,
    restoreMocks: true,
  },
});
