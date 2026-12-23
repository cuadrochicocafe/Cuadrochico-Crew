import { env } from 'cloudflare:test';
import type { AdminTestResponse, StaffLoginResponse } from '@cuadrochico/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { savePosSale, syncPosHistory, syncPosSales } from '../src/posSales';
import { call, mockOutbound, type Outbound, POLOTAB_KEY, type PosOrderMock, STAFF, testEnv } from './helpers';

let out: Outbound;
const on = () => testEnv({ POLOTAB_API_KEY: POLOTAB_KEY });

beforeEach(async () => {
  out = mockOutbound();
  await env.DB.batch(['pos_sales', 'staff_logins'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
});
afterEach(() => {
  vi.restoreAllMocks();
});

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function posOrder(n: number, status: string, amount: number, method = 'card'): PosOrderMock {
  return {
    id: uuid(n),
    status,
    createdAt: `2026-12-18T1${n}:00:00.000Z`,
    orderItems: [],

    discounts: [],
    totalAmount: amount,
    payments: [
      {
        id: uuid(100 + n),
        paymentMethod: method,
        status: 'completed',
        totalAmount: amount,
        terminalId: 'online',
      },
    ],
  } as unknown as PosOrderMock;
}
const rows = async () =>
  (
    await env.DB.prepare('SELECT id, status FROM pos_sales ORDER BY created_at').all<{
      id: string;
      status: string;
    }>()
  ).results;

describe('ventas del POS', () => {
  it('el cron guarda los pedidos y vuelve a pedir los abiertos', async () => {
    out.polotab.orders.set(uuid(1), posOrder(1, 'completed', 80));
    out.polotab.orders.set(uuid(2), posOrder(2, 'in_progress', 45));
    expect(await syncPosSales(on())).toBe(2);
    expect(await rows()).toEqual([
      { id: uuid(1), status: 'completed' },
      { id: uuid(2), status: 'in_progress' },
    ]);
    out.polotab.orders.set(uuid(2), posOrder(2, 'completed', 45));
    await syncPosSales(on());
    expect((await rows())[1]?.status).toBe('completed');
  });

  it('un pedido se guarda una vez aunque se pida varias', async () => {
    out.polotab.orders.set(uuid(3), posOrder(3, 'completed', 30));
    await savePosSale(on(), uuid(3));
    await savePosSale(on(), uuid(3));
    expect(await rows()).toHaveLength(1);
    expect(await savePosSale(testEnv(), uuid(3))).toBe(false);
  });

  it('el botón del admin muestra cómo quedó el pago de la venta de $1', async () => {
    out.polotab.orders.set(uuid(4), posOrder(4, 'completed', 1, 'other'));
    const login = await call('/api/staff/login', { method: 'POST', json: STAFF.manager }, on());
    const token = ((await login.json()) as StaffLoginResponse).token;
    const res = await call(
      '/api/admin/estado/prueba',
      { method: 'POST', json: { channel: 'polotab' }, headers: { authorization: `Bearer ${token}` } },
      on(),
    );
    const body = (await res.json()) as AdminTestResponse;
    expect(body.ok).toBe(true);
    expect(body.detail).toContain('Ventas del POS guardadas: 1');
    expect(body.detail).toContain('paymentMethod=other');
    expect(body.detail).toContain('terminalId=online');
  });

  it('también muestra una venta de prueba de $5, pero no las ventas normales', async () => {
    out.polotab.orders.set(uuid(5), posOrder(5, 'completed', 5, 'other'));
    out.polotab.orders.set(uuid(6), posOrder(6, 'completed', 80));
    const login = await call('/api/staff/login', { method: 'POST', json: STAFF.manager }, on());
    const token = ((await login.json()) as StaffLoginResponse).token;
    const res = await call(
      '/api/admin/estado/prueba',
      { method: 'POST', json: { channel: 'polotab' }, headers: { authorization: `Bearer ${token}` } },
      on(),
    );
    const { detail } = (await res.json()) as AdminTestResponse;
    expect(detail).toContain('Ventas del POS guardadas: 2');
    expect(detail).toContain('$5.00');
    expect(detail).not.toContain('$80.00');
  });
});

describe('histórico de ventas del POS', () => {
  const hist = async () =>
    env.DB.prepare('SELECT done_at, saved FROM pos_history WHERE id = 1').first<{
      done_at: string | null;
      saved: number;
    }>();

  beforeEach(async () => {
    await env.DB.prepare('DELETE FROM pos_history').run();
  });

  it('va hacia atrás desde la venta más vieja guardada, por partes, y termina al llegar al principio', async () => {
    const now = new Date('2026-12-18T20:00:00.000Z');
    for (let n = 1; n <= 9; n++) out.polotab.orders.set(uuid(n), posOrder(n, 'completed', 10 * n));
    // Ya estaba guardada la última (la 9); las 8 anteriores faltan.
    await savePosSale(on(), uuid(9), now);
    // Sin la llave de PoloTab no hace nada.
    expect(await syncPosHistory(testEnv(), now)).toBe(0);

    expect(await syncPosHistory(on(), now)).toBe(8);
    expect((await rows()).map((r) => r.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map(uuid));
    expect(await hist()).toMatchObject({ done_at: null, saved: 8 });

    // Ya no hay nada antes de la primera: termina y no vuelve a llamar a PoloTab.
    expect(await syncPosHistory(on(), now)).toBe(0);
    expect((await hist())?.done_at).toBe(now.toISOString());
    const calls = out.polotab.orderCalls.length;
    expect(await syncPosHistory(on(), now)).toBe(0);
    expect(out.polotab.orderCalls.length).toBe(calls);
  });

  it('no pasa de poco más de un año atrás', async () => {
    const now = new Date('2028-03-01T20:00:00.000Z');
    out.polotab.orders.set(uuid(1), posOrder(1, 'completed', 10));
    out.polotab.orders.set(uuid(2), posOrder(2, 'completed', 20));
    out.polotab.orders.set(uuid(3), {
      ...posOrder(3, 'completed', 30),
      createdAt: '2028-02-29T10:00:00.000Z',
    });
    await savePosSale(on(), uuid(3), now);
    expect(await syncPosHistory(on(), now)).toBe(0);
    expect(await rows()).toHaveLength(1);
    expect((await hist())?.done_at).toBe(now.toISOString());
  });

  it('si PoloTab falla, lo anota y sigue en la siguiente vuelta', async () => {
    out.polotab.orders.set(uuid(1), posOrder(1, 'completed', 10));
    out.polotab.orders.set(uuid(2), posOrder(2, 'completed', 20));
    await savePosSale(on(), uuid(2));
    out.polotab.orderStatus = 503;
    expect(await syncPosHistory(on())).toBe(0);
    expect(await hist()).toMatchObject({ done_at: null, saved: 0 });
    out.polotab.orderStatus = 200;
    expect(await syncPosHistory(on())).toBe(1);
  });
});
