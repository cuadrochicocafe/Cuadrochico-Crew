import { env } from 'cloudflare:test';
import {
  type AdminPickupOrder,
  type AdminPickupOrdersResponse,
  type ApiError,
  type CreatePickupRequest,
  type CreatePickupResponse,
  type DeletePickupResponse,
  type PickupOrderResponse,
  type PickupSlotsResponse,
  type PublicMenuResponse,
  polotabMap,
  type StaffLoginResponse,
} from '@cuadrochico/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { savePublicMenu } from '../src/publicMenu';
import {
  admin,
  call,
  MP_WEBHOOK_SECRET,
  mockOutbound,
  type Outbound,
  POLOTAB_KEY,
  runCron,
  STAFF,
  signedWebhook,
  testEnv,
} from './helpers';

let out: Outbound;
const on = () => testEnv({ POLOTAB_API_KEY: POLOTAB_KEY, PICKUP_ORDERS: 'on' });

const u = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
const TAX = u(900);
const MENU = u(800);
const price = (id: number, amount: number) => ({ id: u(id), amount, channelId: null, contextId: null });
const qc = (min: number, max: number | null) => ({ quantityConstraint: { min, max } });
const LATTE = u(1);
const SAND = u(2);
const G = { leche: u(10), fc: u(11), jarabe: u(12), grano: u(13) };
const C = { entera: u(20), avena: u(21), frio: u(22), caliente: u(23), vainilla: u(24), tolva: u(25) };

/** Menú del canal POS como lo manda PoloTab (con impuestos, menú y límites de cada grupo). */
const posMenu = [
  {
    id: MENU,
    name: 'Clásicas',
    modifierGroups: [],
    items: [
      {
        id: LATTE,
        name: 'Latte',
        taxId: TAX,
        preparationTime: 300,
        menuItem: { menuId: MENU },
        prices: [price(100, 65)],
        modifierGroups: [
          {
            id: G.leche,
            name: 'Tipo de leche',
            ...qc(1, 1),
            modifierItems: [
              { id: C.entera, name: 'Entera', taxId: TAX, prices: [price(101, 0)] },
              { id: C.avena, name: 'Avena', taxId: TAX, prices: [price(102, 0)] },
            ],
          },
          {
            id: G.fc,
            name: 'F/C',
            ...qc(1, 1),
            modifierItems: [
              { id: C.frio, name: 'Frio', taxId: TAX, prices: [price(103, 0)] },
              { id: C.caliente, name: 'Caliente', taxId: TAX, prices: [price(104, 0)] },
            ],
          },
          {
            id: G.jarabe,
            name: 'Jarabes',
            ...qc(0, null),
            modifierItems: [{ id: C.vainilla, name: 'Vainilla', taxId: TAX, prices: [price(105, 5)] }],
          },
          {
            id: G.grano,
            name: 'Grano',
            ...qc(1, 1),
            modifierItems: [{ id: C.tolva, name: 'Tolva', taxId: TAX, prices: [price(106, 0)] }],
          },
        ],
      },
      {
        id: SAND,
        name: 'Sándwich',
        taxId: TAX,
        preparationTime: 900,
        menuItem: { menuId: MENU },
        prices: [price(110, 95)],
      },
    ],
  },
];

const latte = (over: Record<string, string[]> = {}) => ({
  itemId: LATTE,
  qty: 1,
  choices: { [G.leche]: [C.avena], [G.fc]: [C.caliente], [G.jarabe]: [C.vainilla], ...over },
});

const input = (over: Partial<CreatePickupRequest> = {}): CreatePickupRequest => ({
  customer: { name: 'Ana López', phone: '81 1234 5678', email: 'ana@example.com' },
  time: 'asap',
  lines: [latte()],
  notes: '',
  ...over,
});

// Lunes 21 de diciembre de 2026, 10:00 en Monterrey (abre 08:00–21:00).
const MONDAY_10 = new Date('2026-12-21T16:00:00Z');
const at = (iso: string) => vi.setSystemTime(new Date(iso));

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(MONDAY_10);
  out = mockOutbound();
  out.polotab.menus = posMenu;
  await env.DB.batch(
    ['pickup_events', 'pickup_orders', 'pos_menu', 'polotab_pauses', 'staff_logins'].map((t) =>
      env.DB.prepare(`DELETE FROM ${t}`),
    ),
  );
  await savePublicMenu(env.DB, posMenu, polotabMap.channelId, MONDAY_10);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function create(body = input(), e = on()) {
  const res = await call('/api/pickup', { method: 'POST', json: body }, e);
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as CreatePickupResponse;
}
const row = (code: string) =>
  env.DB.prepare('SELECT * FROM pickup_orders WHERE code = ?').bind(code).first<{
    status: string;
    pickup_time: string;
    polotab_id: string;
    total_cents: number;
    refunded_at: string | null;
  }>();

let paymentSeq = 5000;
async function pay(code: string, amount: number, e = on()) {
  const id = ++paymentSeq;
  out.payments.set(String(id), {
    id,
    status: 'approved',
    external_reference: code,
    transaction_amount: amount,
    fee_details: [{ type: 'mercadopago_fee', amount: 3.5 }],
  });
  const res = await signedWebhook(String(id), MP_WEBHOOK_SECRET, e);
  expect(res.status).toBe(200);
  return id;
}
const status = async (code: string, token: string, extra = '') => {
  const res = await call(`/api/pickup/${code}?t=${token}${extra}`, {}, on());
  return res.status === 200 ? ((await res.json()) as PickupOrderResponse).order : null;
};
const posWebhook = (id: string) =>
  call('/api/webhooks/polotab', { method: 'POST', json: { type: 'orders.updated', data: { id } } }, on());

describe('horarios de hoy', () => {
  it('apagado sin PICKUP_ORDERS = "on" (y el menú lo dice)', async () => {
    const e = testEnv({ POLOTAB_API_KEY: POLOTAB_KEY });
    const res = (await (await call('/api/pickup/horarios?lead=10', {}, e)).json()) as PickupSlotsResponse;
    expect(res).toMatchObject({ enabled: false, day: null });
    expect(((await (await call('/api/menu', {}, e)).json()) as PublicMenuResponse).pickup).toBe(false);
    const post = await call('/api/pickup', { method: 'POST', json: input() }, e);
    expect(post.status).toBe(409);
  });

  it('encendido: bloques de 10 min desde ahora + anticipación', async () => {
    const res = (await (await call('/api/pickup/horarios?lead=10', {}, on())).json()) as PickupSlotsResponse;
    expect(res.enabled).toBe(true);
    expect(res.day?.asap).toBe('10:10');
    expect(res.day?.slots.at(-1)?.time).toBe('20:30');
    expect(((await (await call('/api/menu', {}, on())).json()) as PublicMenuResponse).pickup).toBe(true);
  });
});

describe('POST /api/pickup', () => {
  it('aparta la hora y manda a Mercado Pago por el total con precios del POS', async () => {
    const created = await create(input({ lines: [latte(), { itemId: SAND, qty: 1, choices: {} }] }));
    expect(created.code).toMatch(/^PU-/);
    expect(created.checkoutUrl).toBe(`https://mp.test/checkout/${created.code}`);
    const pref = out.preferences[0] as {
      external_reference: string;
      items: { unit_price: number }[];
      back_urls: { success: string };
    };
    expect(pref.external_reference).toBe(created.code);
    expect(pref.items[0]?.unit_price).toBe(70 + 95);
    expect(pref.back_urls.success).toBe(
      `https://pedidos.test/pickup/${created.code}?t=${created.accessToken}`,
    );
    // Lleva sandwich (15 min en el POS): 20 min de anticipación → 10:20.
    expect((await row(created.code))?.pickup_time).toBe('10:20');
    const order = await status(created.code, created.accessToken);
    expect(order).toMatchObject({
      status: 'pending_payment',
      totalCents: 16500,
      checkoutUrl: created.checkoutUrl,
    });
    expect(await status(created.code, 'otro-token')).toBeNull();
  });

  it('el servidor valida el carrito (frío o caliente es obligatorio)', async () => {
    const res = await call(
      '/api/pickup',
      { method: 'POST', json: input({ lines: [latte({ [G.fc]: [] })] }) },
      on(),
    );
    expect(res.status).toBe(422);
    expect(((await res.json()) as ApiError & { messages: string[] }).messages).toEqual([
      'A «Latte» le falta elegir temperatura.',
    ]);
  });

  it('3 pedidos por bloque: el cuarto no entra y «lo antes posible» pasa al siguiente', async () => {
    for (const n of [1, 2, 3])
      await create(
        input({
          time: '10:10',
          customer: { name: `Cliente ${n}`, phone: `811234560${n}`, email: `c${n}@x.mx` },
        }),
      );
    const full = await call('/api/pickup', { method: 'POST', json: input({ time: '10:10' }) }, on());
    expect(full.status).toBe(409);
    expect(await full.json()).toMatchObject({ error: 'pickup_slot', problem: 'slot_full' });
    const next = await create(input());
    expect((await row(next.code))?.pickup_time).toBe('10:20');
  });

  it('sin pagar se libera a los 15 minutos', async () => {
    for (const n of [1, 2, 3])
      await create(
        input({
          time: '10:30',
          customer: { name: `Cliente ${n}`, phone: `811234560${n}`, email: `c${n}@x.mx` },
        }),
      );
    at('2026-12-21T16:16:00Z');
    await runCron(on());
    const { results } = await env.DB.prepare('SELECT status FROM pickup_orders').all<{ status: string }>();
    expect(results.every((r) => r.status === 'expired')).toBe(true);
    await create(input({ time: '10:30' }));
  });

  it('máximo 2 sin pagar por persona', async () => {
    await create();
    await create();
    const res = await call('/api/pickup', { method: 'POST', json: input() }, on());
    expect(res.status).toBe(429);
  });
});

describe('pago y POS', () => {
  it('lo antes posible: al pagar entra al POS publicado, con el total exacto', async () => {
    const created = await create();
    const paymentId = await pay(created.code, 70);
    const r = await row(created.code);
    expect(r?.status).toBe('preparing');
    const pos = out.polotab.orders.get(r?.polotab_id ?? '');
    expect(pos).toMatchObject({
      status: 'in_progress',
      type: 'takeout',
      externalOrderReference: created.code,
      totalAmount: 70,
      payments: [
        { paymentMethod: 'other', status: 'completed', totalAmount: 70, paymentAuthCode: String(paymentId) },
      ],
    });
    expect(String(pos?.notes)).toContain('PICK-UP WEB · pagado');
    // Tolva (interno) + avena + caliente + vainilla.
    expect(pos?.orderItems[0]?.orderItemModifiers).toHaveLength(4);
    expect(out.telegram).toEqual([]);
    expect(out.mails[0]?.subject).toBe(`Pedido ${created.code} · recoge hoy a las 10:10`);
    expect(out.mails[0]?.text).toContain(`/pickup/${created.code}?t=${created.accessToken}`);
    // El webhook repetido no duplica nada.
    await signedWebhook(String(paymentId), MP_WEBHOOK_SECRET, on());
    expect(
      out.polotab.orderCalls.filter((c) => c.method === 'POST' && c.path === '/orders/v1/orders'),
    ).toHaveLength(1);
  });

  it('para más tarde: entra al POS 40 minutos antes (cron)', async () => {
    const created = await create(input({ time: '13:00' }));
    await pay(created.code, 70);
    expect((await row(created.code))?.status).toBe('paid');
    expect(out.polotab.orders.size).toBe(0);
    at('2026-12-21T18:25:00Z'); // 12:25
    await runCron(on());
    expect((await row(created.code))?.status).toBe('preparing');
    expect(out.polotab.orders.size).toBe(1);
  });

  it('al volver de Mercado Pago con el id del pago se ve pagado aunque no llegue el webhook', async () => {
    const created = await create(input({ time: '13:00' }));
    out.payments.set('7777', {
      id: 7777,
      status: 'approved',
      external_reference: created.code,
      transaction_amount: 70,
      fee_details: [],
    });
    const order = await status(created.code, created.accessToken, '&payment_id=7777&status=approved');
    expect(order?.status).toBe('paid');
  });

  it('refleja «listo» y «entregado» del POS', async () => {
    const created = await create();
    await pay(created.code, 70);
    const id = (await row(created.code))?.polotab_id ?? '';
    const pos = out.polotab.orders.get(id);
    if (!pos) throw new Error('sin pedido en el POS');
    pos.status = 'waiting_for_pickup';
    await posWebhook(id);
    expect((await status(created.code, created.accessToken))?.status).toBe('ready');
    expect(out.mails.at(-1)?.subject).toBe(`¡Tu pedido ${created.code} está listo!`);
    pos.status = 'completed';
    pos.finishedAt = new Date().toISOString();
    await posWebhook(id);
    expect((await row(created.code))?.status).toBe('completed');
  });

  it('la comanda terminada en el comandero cuenta como lista', async () => {
    const created = await create(input({ lines: [latte(), { itemId: SAND, qty: 1, choices: {} }] }));
    await pay(created.code, 165);
    const id = (await row(created.code))?.polotab_id ?? '';
    const pos = out.polotab.orders.get(id);
    if (!pos) throw new Error('sin pedido en el POS');
    expect(pos.status).toBe('in_progress');
    // Solo una de dos: sigue en preparación.
    pos.orderItems = pos.orderItems.map((l, i) => (i === 0 ? { ...l, status: 'completed' } : l));
    await posWebhook(id);
    expect((await status(created.code, created.accessToken))?.status).toBe('preparing');
    pos.orderItems = pos.orderItems.map((l) => ({ ...l, status: 'completed' }));
    await posWebhook(id);
    expect((await status(created.code, created.accessToken))?.status).toBe('ready');
    expect(out.mails.at(-1)?.subject).toBe(`¡Tu pedido ${created.code} está listo!`);
  });

  it('si PoloTab falla, avisa una vez y el cron reintenta', async () => {
    out.polotab.orderStatus = 500;
    const created = await create();
    await pay(created.code, 70);
    expect((await row(created.code))?.status).toBe('paid');
    expect(out.telegram.filter((t) => t.includes('PoloTab falló'))).toHaveLength(1);
    await runCron(on());
    expect(out.telegram.filter((t) => t.includes('PoloTab falló'))).toHaveLength(1);
    out.polotab.orderStatus = 200;
    await runCron(on());
    expect((await row(created.code))?.status).toBe('preparing');
  });
});

describe('el cliente cambia o borra un pedido sin pagar', () => {
  const borrar = (code: string, token: string) =>
    call(`/api/pickup/${code}/borrar?t=${token}`, { method: 'POST' }, on());

  it('borra, libera la hora y regresa lo que tenía (sin los grupos internos del POS)', async () => {
    for (const n of [1, 2, 3])
      await create(
        input({
          time: '10:30',
          customer: { name: `Cliente ${n}`, phone: `811234560${n}`, email: `c${n}@x.mx` },
        }),
      );
    const full = await call('/api/pickup', { method: 'POST', json: input({ time: '10:30' }) }, on());
    expect(full.status).toBe(409);
    const first = (await env.DB.prepare(
      "SELECT code FROM pickup_orders WHERE customer_email = 'c1@x.mx'",
    ).first<{ code: string }>()) as { code: string };
    // Sin el token correcto no se puede.
    expect((await borrar(first.code, 'otro')).status).toBe(404);
    const again = await create(input({ lines: [latte(), { itemId: SAND, qty: 2, choices: {} }] }));
    const res = await borrar(again.code, again.accessToken);
    expect(res.status).toBe(200);
    const body = (await res.json()) as DeletePickupResponse;
    expect(body.order).toMatchObject({ status: 'cancelled', statusTitle: 'Pedido borrado' });
    expect(body.cart).toEqual([
      {
        itemId: LATTE,
        qty: 1,
        choices: { [G.leche]: [C.avena], [G.fc]: [C.caliente], [G.jarabe]: [C.vainilla] },
      },
      { itemId: SAND, qty: 2, choices: {} },
    ]);
    // Doble clic: igual responde.
    expect((await borrar(again.code, again.accessToken)).status).toBe(200);
    expect(out.polotab.orders.size).toBe(0);
  });

  it('uno pagado no se borra', async () => {
    const created = await create();
    await pay(created.code, 70);
    const res = await borrar(created.code, created.accessToken);
    expect(res.status).toBe(409);
    expect((await row(created.code))?.status).not.toBe('cancelled');
  });

  it('si paga uno ya borrado (otra pestaña), se le devuelve solo', async () => {
    const created = await create();
    await borrar(created.code, created.accessToken);
    const id = await pay(created.code, 70);
    expect(out.refunds).toEqual([{ paymentId: String(id), idempotencyKey: `refund-${created.code}-${id}` }]);
    expect((await row(created.code))?.status).toBe('cancelled');
    expect(out.polotab.orders.size).toBe(0);
    expect(out.telegram.at(-1)).toContain('Ya se devolvió');
  });
});

describe('agotado en el POS', () => {
  it('lo que se pausó hace un momento ya no se cobra', async () => {
    await call('/api/menu', {}, on());
    out.polotab.pauses = [
      { entityId: C.avena, entityType: 'item', unavailableUntil: '2026-12-22T06:00:00Z' },
    ];
    vi.setSystemTime(new Date(MONDAY_10.getTime() + 61_000));
    const res = await call('/api/pickup', { method: 'POST', json: input() }, on());
    expect(res.status).toBe(422);
    expect(((await res.json()) as { messages: string[] }).messages).toEqual([
      '«Avena» (de Latte) se acabó por hoy.',
    ]);
  });
});

describe('admin', () => {
  const list = async () =>
    ((await (await admin('/api/admin/pickup', {}, on())).json()) as AdminPickupOrdersResponse).orders;

  it('lista los de hoy y un gerente cancela con devolución y anulación en el POS', async () => {
    const created = await create();
    const paymentId = await pay(created.code, 70);
    expect((await list()).map((o) => [o.code, o.status, o.posStage])).toEqual([
      [created.code, 'preparing', 'published'],
    ]);

    const login = await call('/api/staff/login', { method: 'POST', json: STAFF.barista }, on());
    const token = ((await login.json()) as StaffLoginResponse).token;
    const barista = await call(
      `/api/admin/pickup/${created.code}/cancel`,
      { method: 'POST', headers: { authorization: `Bearer ${token}` } },
      on(),
    );
    expect(barista.status).toBe(403);

    const res = await admin(`/api/admin/pickup/${created.code}/cancel`, { method: 'POST' }, on());
    expect(res.status).toBe(200);
    const { order } = (await res.json()) as { order: AdminPickupOrder };
    expect(order).toMatchObject({ status: 'cancelled', posStage: 'closed' });
    expect(out.refunds).toEqual([{ paymentId: String(paymentId), idempotencyKey: `refund-${created.code}` }]);
    expect(out.polotab.orders.get((await row(created.code))?.polotab_id ?? '')?.status).toBe('void');
    expect((await row(created.code))?.refunded_at).not.toBeNull();
  });

  it('si Mercado Pago no devuelve, no se cancela', async () => {
    const created = await create();
    await pay(created.code, 70);
    out.refundStatus = 400;
    const res = await admin(`/api/admin/pickup/${created.code}/cancel`, { method: 'POST' }, on());
    expect(res.status).toBe(502);
    expect((await row(created.code))?.status).toBe('preparing');
  });
});
