import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultMenu, PHOTO_FILES, photoFor } from '../src';

const dir = join(__dirname, '../../../apps/web/public/fotos');

describe('fotos del menú', () => {
  it('cada foto tiene sus dos archivos', () => {
    const files = new Set(readdirSync(dir));
    for (const f of PHOTO_FILES) {
      expect(files.has(`${f}.webp`), f).toBe(true);
      expect(files.has(`${f}-mini.webp`), f).toBe(true);
    }
  });

  it('se busca por nombre sin acentos ni mayúsculas', () => {
    expect(photoFor('Matcha Latte')?.src).toBe('/fotos/matcha-latte.webp');
    expect(photoFor('  matcha   LATTE ')?.mini).toBe('/fotos/matcha-latte-mini.webp');
    expect(photoFor('Selección CC')?.src).toBe('/fotos/metodos.webp');
    expect(photoFor('One & one')?.src).toBe('/fotos/one-and-one.webp');
    expect(photoFor('Sandwich Mix de Quesos')).toBeNull();
  });

  it('todas las bebidas de mayoreo tienen foto', () => {
    for (const item of defaultMenu.items) expect(photoFor(item.name), item.name).not.toBeNull();
  });
});
