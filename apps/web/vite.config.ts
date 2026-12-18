import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import preact from '@preact/preset-vite';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const require = createRequire(import.meta.url);

/**
 * Fuentes de la marca con nombre fijo en /fonts/ para la página de enlaces (la arma el Worker, sin Vite, y no
 * conoce los nombres con hash). Salen de los mismos paquetes @fontsource, sin copiar binarios al repositorio.
 */
const FIXED_FONTS: Record<string, string> = {
  'playfair-700.woff2': '@fontsource/playfair-display/files/playfair-display-latin-700-normal.woff2',
  'outfit-400.woff2': '@fontsource/outfit/files/outfit-latin-400-normal.woff2',
  'outfit-600.woff2': '@fontsource/outfit/files/outfit-latin-600-normal.woff2',
  'caveat-600.woff2': '@fontsource/caveat/files/caveat-latin-600-normal.woff2',
};
const fixedFonts = (): Plugin => ({
  name: 'fixed-fonts',
  apply: 'build',
  generateBundle() {
    for (const [name, mod] of Object.entries(FIXED_FONTS))
      this.emitFile({ type: 'asset', fileName: `fonts/${name}`, source: readFileSync(require.resolve(mod)) });
  },
});

export default defineConfig({
  plugins: [preact(), fixedFonts()],
  server: {
    // El worker (`pnpm dev:api`) responde /api en local.
    proxy: { '/api': 'http://localhost:8787' },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Celulares viejos: Safari 14 y Chrome 87 en adelante.
    target: ['es2020', 'safari14', 'chrome87'],
    // /menu sale de menu.html (misma app, otro título y vista previa al compartir la liga).
    rollupOptions: { input: { index: 'index.html', menu: 'menu.html' } },
  },
  test: {
    environment: 'happy-dom',
    include: ['test/**/*.test.{ts,tsx}'],
  },
});
