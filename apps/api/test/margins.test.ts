import { env } from 'cloudflare:test';
import type { MarginDashboard } from '@cuadrochico/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { marginDashboard } from '../src/margins';
import { backfillPosSaleLines } from '../src/posSales';
import { admin, call, STAFF, testEnv } from './helpers';

// Relativo a hoy: la ruta usa la hora real.
const NOW = new Date();
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

const sale = (id: string, createdAt: string, raw: Record<string, unknown>) =>
  env.DB.prepare(
    `INSERT INTO pos_sales (id, created_at, status, total_cents, data_json, fetched_at)
     VALUES (?, ?, 'completed', 0, ?, ?)`,
  ).bind(id, createdAt, JSON.stringify(raw), createdAt);

const ing = (name: string, cents: number, qty: number, unit: string) =>
  env.DB.prepare(
    `INSERT INTO team_ingredients (key, name, price_cents, qty, unit, created_by, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, 'x', 'x', '')`,
  ).bind(name.toLowerCase(), name, cents, qty, unit);

const recipe = (data: Record<string, unknown>) =>
  env.DB.prepare(
    `INSERT INTO team_recipes (key, name, kind, data_json, created_by, updated_by, updated_at)
     VALUES (?, ?, 'drink', ?, 'x', 'x', '')`,
  ).bind(String(data.nombre).toLowerCase(), data.nombre, JSON.stringify(data));

beforeEach(async () => {
  await env.DB.batch(
    [
      'pos_sales',
      'pos_menu',
      'team_ingredients',
      'team_recipes',
      'team_settings',
      'team_catalog_tabs',
      'pos_recipe_links',
    ].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
  await env.DB.batch([
    sale('s1', daysAgo(2), {
      orderItems: [
        {
          itemId: 'latte',
          name: 'Latte',
          quantity: 2,
          totalAmount: 116,
          orderItemModifiers: [{ modifierItemId: 'shot', name: 'Shot extra', quantity: 1 }],
        },
        { itemId: 'taza', name: 'Taza Cuadrochico', quantity: 1, totalAmount: 232 },
      ],
    }),
    sale('s2', daysAgo(1), {
      orderItems: [{ itemId: 'flat', name: 'Flat white', quantity: 1, totalAmount: 58 }],
    }),
    ing('Café en grano', 40000, 1000, 'g'),
    ing('Leche', 3000, 1, 'l'),
    recipe({
      nombre: 'Latte',
      filas: [
        { n: 'Café en grano', c: '18', u: 'g' },
        { n: 'Leche', c: '200', u: 'ml' },
      ],
    }),
    recipe({ nombre: 'Shot extra', filas: [{ n: 'Café en grano', c: '9', u: 'g' }] }),
    recipe({
      nombre: 'Flat',
      filas: [
        { n: 'Café en grano', c: '18', u: 'g' },
        { n: 'Leche', c: '120', u: 'ml' },
      ],
    }),
    env.DB.prepare(
      `INSERT INTO team_settings (key, value_json, updated_by, updated_at)
       VALUES ('params', '{"fijo":1,"envases":{"llevar_caliente":3}}', 'x', '')`,
    ),
    env.DB.prepare(
      `INSERT INTO team_catalog_tabs (tab_key, gid, csv, rows) VALUES ('param', '1', ?, 3)`,
    ).bind('Parámetro,Valor\nIVA,16\nCosto fijo por bebida,5\n'),
  ]);
  await backfillPosSaleLines(env.DB);
});

describe('margen de lo vendido', () => {
  it('costea con recetas, ajustes de la app sobre el catálogo y quita el IVA', async () => {
    const d = await marginDashboard(testEnv(), 7, NOW);
    expect(d.recipes.map((r) => [r.name, r.cents])).toEqual([
      ['Flat', 720 + 360 + 400],
      ['Latte', 720 + 600 + 400],
      ['Shot extra', 360 + 400],
    ]);
    const latte = d.rows.find((r) => r.itemId === 'latte');
    // 2 × 17.20 + 2 shots × 3.60 de insumos = 41.60; venta sin IVA 100.00
    expect(latte).toMatchObject({
      qty: 2,
      netCents: 10000,
      costCents: 4160,
      marginCents: 5840,
      marginPct: 58.4,
    });
    expect(d.rows.find((r) => r.itemId === 'flat')?.recipe).toBeNull();
    expect(d.mods).toMatchObject([{ itemId: 'shot', qty: 2, unitCostCents: 360 }]);
  });

  it('un gerente liga a mano un producto o lo marca como «no lleva receta»', async () => {
    const put = (json: unknown) => admin('/api/admin/margen/liga', { method: 'PUT', json });
    expect((await put({ itemId: 'flat', kind: 'item', recipeKey: 'flat' })).status).toBe(200);
    expect((await put({ itemId: 'taza', kind: 'item', recipeKey: '' })).status).toBe(200);
    expect((await put({ itemId: 'taza', kind: 'nada', recipeKey: '' })).status).toBe(400);

    const res = await admin('/api/admin/margen?days=7');
    expect(res.status).toBe(200);
    const d = (await res.json()) as MarginDashboard;
    expect(d.rows.find((r) => r.itemId === 'flat')?.recipe).toEqual({
      key: 'flat',
      name: 'Flat',
      manual: true,
    });
    expect(d.rows.find((r) => r.itemId === 'taza')).toMatchObject({ skip: true, costCents: null });

    await put({ itemId: 'flat', kind: 'item', recipeKey: null });
    const again = (await (await admin('/api/admin/margen?days=7')).json()) as MarginDashboard;
    expect(again.rows.find((r) => r.itemId === 'flat')?.recipe).toBeNull();
    expect((await admin('/api/admin/margen?days=5')).status).toBe(400);
  });

  it('solo gerentes', async () => {
    const login = await call('/api/staff/login', { method: 'POST', json: STAFF.barista });
    const { token } = (await login.json()) as { token: string };
    const res = await call('/api/admin/margen?days=7', { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(403);
  });
});
