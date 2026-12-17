import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { backfillPosSaleLines, salesDashboard } from '../src/posSales';
import { testEnv } from './helpers';

const sale = (id: string, createdAt: string, status: string, total: number, raw: Record<string, unknown>) =>
  env.DB.prepare(
    `INSERT INTO pos_sales (id, created_at, status, total_cents, data_json, fetched_at) VALUES (?, ?, ?, ?, ?, ?)`,
  ).bind(id, createdAt, status, total, JSON.stringify(raw), createdAt);

beforeEach(async () => {
  await env.DB.batch(['pos_sales', 'pos_menu'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.batch([
    // Martes 15 dic, 9:30 en Monterrey.
    sale('s1', '2026-12-15T15:30:00.000Z', 'completed', 15000, {
      orderItems: [
        {
          itemId: 'latte',
          name: 'Latte',
          quantity: 2,
          totalAmount: 130,
          orderItemModifiers: [{ modifierItemId: 'avena', name: 'Avena', quantity: 1 }],
        },
        { itemId: 'concha', name: 'Concha', quantity: 1, totalAmount: 20 },
        { itemId: 'x', name: 'Anulado', quantity: 1, status: 'void' },
      ],
      payments: [{ paymentMethod: 'card', totalAmount: 150 }],
    }),
    // Miércoles 16 dic, 20:00 en Monterrey (ya es 17 en UTC). Sin nombre ni importe en la línea.
    sale('s2', '2026-12-17T02:00:00.000Z', 'completed', 6500, {
      orderItems: [{ itemId: 'mocha', quantity: 1 }],
      payments: [{ paymentMethod: 'cash' }],
    }),
    sale('s3', '2026-12-16T15:00:00.000Z', 'void', 9900, { orderItems: [], payments: [] }),
    sale('s4', '2026-12-16T16:00:00.000Z', 'in_progress', 5000, { orderItems: [], payments: [] }),
    // Periodo anterior.
    sale('s5', '2026-12-05T16:00:00.000Z', 'completed', 10000, { orderItems: [], payments: [] }),
    env.DB.prepare(
      `INSERT INTO pos_menu (id, menu_json, saved_at, names_json) VALUES (1, '{"sections":[]}', '', '{"mocha":"Mocha"}')`,
    ),
  ]);
});

describe('tablero de ventas', () => {
  it('lee líneas y pagos de las ventas guardadas antes', async () => {
    expect(await backfillPosSaleLines(env.DB)).toBe(5);
    expect(await backfillPosSaleLines(env.DB)).toBe(0);
  });

  it('suma ventas completadas por día, hora, producto, opción y forma de pago', async () => {
    await backfillPosSaleLines(env.DB);
    const d = await salesDashboard(testEnv(), 7, new Date('2026-12-17T18:00:00.000Z'));
    expect(d).toMatchObject({
      from: '2026-12-11',
      to: '2026-12-17',
      days: 7,
      withLines: 2,
      firstDay: '2026-12-05',
    });
    expect(d.totals).toEqual({ cents: 21500, tickets: 2 });
    expect(d.prev).toEqual({ cents: 10000, tickets: 1 });
    expect(d.byDay).toHaveLength(7);
    expect(d.byDay.filter((x) => x.tickets)).toEqual([
      { date: '2026-12-15', cents: 15000, tickets: 1 },
      { date: '2026-12-16', cents: 6500, tickets: 1 },
    ]);
    expect(d.heat[1]?.[9]).toBe(1); // martes 9 h
    expect(d.heat[2]?.[20]).toBe(1); // miércoles 20 h
    expect(d.heat.flat().reduce((a, b) => a + b, 0)).toBe(2);
    expect(d.top).toEqual([
      { name: 'Latte', qty: 2, cents: 13000 },
      { name: 'Concha', qty: 1, cents: 2000 },
      { name: 'Mocha', qty: 1, cents: null },
    ]);
    expect(d.mods).toEqual([{ name: 'Avena', qty: 1 }]);
    expect(d.pay).toEqual([
      { method: 'card', cents: 15000, tickets: 1 },
      { method: 'cash', cents: 6500, tickets: 1 },
    ]);
  });
});
