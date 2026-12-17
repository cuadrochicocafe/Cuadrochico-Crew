import { env } from 'cloudflare:test';
import type { AdminTestResponse, StaffLoginResponse } from '@cuadrochico/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { savePosSale, syncPosSales } from '../src/posSales';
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
