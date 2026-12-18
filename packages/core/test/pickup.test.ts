import { describe, expect, it } from 'vitest';
import {
  buildPickupPosOrder,
  defaultSelection,
  defaultSettings,
  PICKUP_RULES,
  PickupInputSchema,
  pickupDay,
  pickupLeadMinutes,
  pickupPublishAt,
  pickupStatusFromPos,
  pricePickupCart,
  readPosMenu,
  readPosOrder,
  resolvePickupTime,
  withAvailability,
} from '../src';

const CH = 'chan-pos';
const TAX = 'tax-iva';
const price = (id: string, amount: number) => ({ id, amount });
const qc = (min: number, max: number | null) => ({ quantityConstraint: { min, max } });

const raw = [
  {
    id: 'm-clasicas',
    name: 'Clásicas',
    items: [
      {
        id: 'latte',
        name: 'Latte',
        taxId: TAX,
        preparationTime: 300,
        menuItem: { menuId: 'm-clasicas' },
        prices: [price('pr-latte', 65)],
        modifierGroups: [
          {
            id: 'g-leche',
            name: 'Tipo de leche',
            ...qc(1, 1),
            modifierItems: [
              { id: 'entera', name: 'Entera', taxId: TAX, prices: [price('pr-entera', 0)] },
              { id: 'avena', name: 'Avena', taxId: TAX, prices: [price('pr-avena', 0)] },
              { id: 'na', name: 'N/A', taxId: TAX, prices: [price('pr-na', 0)] },
            ],
          },
          {
            id: 'g-fc',
            name: 'F/C',
            ...qc(1, 1),
            modifierItems: [
              { id: 'frio', name: 'Frio', taxId: TAX, prices: [price('pr-frio', 0)] },
              { id: 'caliente', name: 'Caliente', taxId: TAX, prices: [price('pr-cal', 0)] },
            ],
          },
          {
            id: 'g-jarabe',
            name: 'Jarabes',
            ...qc(0, null),
            modifierItems: [
              { id: 'vainilla', name: 'Vainilla', taxId: TAX, prices: [price('pr-vai', 5)] },
              { id: 'caramelo', name: 'Caramelo', taxId: TAX, prices: [price('pr-car', 5)] },
            ],
          },
          // Ajuste interno del POS (una sola opción gratis, obligatoria): no se ve, pero va en el pedido.
          {
            id: 'g-tolva',
            name: 'Grano',
            ...qc(1, 1),
            modifierItems: [{ id: 'tolva', name: 'Tolva', taxId: TAX, prices: [price('pr-tolva', 0)] }],
          },
        ],
      },
      { id: 'sin-iva', name: 'Galleta rara', prices: [price('pr-x', 20)] },
    ],
  },
  {
    id: 'm-alimentos',
    name: 'Alimentos',
    items: [
      {
        id: 'sandwich',
        name: 'Sándwich',
        taxId: TAX,
        menuItem: { menuId: 'm-alimentos' },
        prices: [price('pr-sand', 95)],
      },
    ],
  },
];

const now = new Date('2026-12-21T15:00:00Z'); // lunes 09:00 en Monterrey (abre 08:00–21:00)
const read = readPosMenu(raw, CH, now);
if (!read) throw new Error('menú de prueba inválido');
const { catalog } = read;
const menu = withAvailability(read.menu, new Set());
const latte = menu.sections[0]?.items[0];
if (!latte) throw new Error('sin latte');

describe('readPosMenu: catálogo para pedir', () => {
  it('guarda ids de precio, impuesto, menú y tiempo de preparación', () => {
    expect(catalog.items.latte).toMatchObject({
      priceId: 'pr-latte',
      taxId: TAX,
      cents: 6500,
      menuId: 'm-clasicas',
      prepMinutes: 5,
    });
    expect(catalog.items.latte?.choices['g-jarabe']?.vainilla).toEqual({
      priceId: 'pr-vai',
      taxId: TAX,
      cents: 500,
    });
  });

  it('el grupo interno obligatorio va fijo y no se muestra', () => {
    expect(catalog.items.latte?.fixed).toEqual([
      { priceId: 'pr-tolva', taxId: TAX, cents: 0, modifierGroupId: 'g-tolva', itemId: 'tolva' },
    ]);
    expect(latte.groups.map((g) => g.name)).toEqual(['Tipo de leche', 'Temperatura', 'Jarabes']);
  });

  it('sin impuesto no se puede pedir; alimentos tardan 15 min si el POS no dice', () => {
    expect(catalog.items['sin-iva']).toBeUndefined();
    expect(catalog.items.sandwich?.prepMinutes).toBe(15);
  });

  it('lee los límites de quantityConstraint y no adivina frío o caliente', () => {
    expect(latte.groups.map((g) => [g.min, g.max])).toEqual([
      [1, 1],
      [1, 1],
      [0, 1],
    ]);
    expect(defaultSelection(latte)).toEqual({ 'g-leche': ['entera'], 'g-fc': [], 'g-jarabe': [] });
    const americano = {
      ...latte,
      name: 'Americano',
      groups: latte.groups.map((g) => ({
        ...g,
        choices:
          g.id === 'g-leche'
            ? [...g.choices, { id: 'na', name: 'Sin leche', priceCents: 0, available: true }]
            : g.choices,
      })),
    };
    expect(defaultSelection(americano)['g-leche']).toEqual(['na']);
  });
});

describe('horarios de hoy', () => {
  it('anticipación: 10 min solo barra, 20 con sandwich, más por tamaño', () => {
    const bar = (qty: number) => ({ prepMinutes: 5, qty });
    const sandwich = (qty: number) => ({ prepMinutes: 15, qty });
    expect(pickupLeadMinutes([bar(1)], 7000)).toBe(10);
    expect(pickupLeadMinutes([bar(3)], 21000)).toBe(10);
    expect(pickupLeadMinutes([bar(5)], 35000)).toBe(14); // 2 piezas de más
    expect(pickupLeadMinutes([bar(2), sandwich(1)], 23500)).toBe(20);
    expect(pickupLeadMinutes([bar(3), sandwich(3)], 49500)).toBe(30); // 2 sandwiches de más
    expect(pickupLeadMinutes([bar(6)], 48000)).toBe(16);
    expect(pickupLeadMinutes([bar(7)], 50000)).toBe(30); // $500 o más
    expect(pickupLeadMinutes([bar(2), sandwich(6)], 70000)).toBe(45);
    // Un producto de 10 min o más cuenta como de cocina.
    expect(pickupLeadMinutes([{ prepMinutes: 10, qty: 1 }], 9000)).toBe(20);
  });

  it('bloques de 10 min desde ahora + anticipación hasta 30 min antes de cerrar', () => {
    const day = pickupDay(now, defaultSettings, 10);
    expect(day.problem).toBeUndefined();
    expect(day.slots[0]?.time).toBe('09:10');
    expect(day.slots.at(-1)?.time).toBe('20:30');
    expect(day.asap).toBe('09:10');
  });

  it('redondea hacia arriba al siguiente bloque', () => {
    const day = pickupDay(new Date('2026-12-21T15:03:00Z'), defaultSettings, 10); // 09:03 + 10 = 09:13
    expect(day.slots[0]?.time).toBe('09:20');
  });

  it('antes de abrir: el primero es después de la apertura', () => {
    const day = pickupDay(new Date('2026-12-21T12:00:00Z'), defaultSettings, 10); // 06:00
    expect(day.slots[0]?.time).toBe('08:10');
  });

  it('un bloque con 3 pedidos está lleno y lo antes posible salta al siguiente', () => {
    const day = pickupDay(now, defaultSettings, 10, { '09:10': PICKUP_RULES.ordersPerBlock });
    expect(day.slots[0]).toEqual({ time: '09:10', available: false });
    expect(day.asap).toBe('09:20');
    expect(resolvePickupTime('09:10', now, defaultSettings, 10, { '09:10': 3 })).toEqual({
      ok: false,
      problem: 'slot_full',
    });
    expect(resolvePickupTime('asap', now, defaultSettings, 10, { '09:10': 3 })).toEqual({
      ok: true,
      time: '09:20',
    });
  });

  it('ya tarde no quedan bloques; feriados y Nochebuena cerrado', () => {
    expect(pickupDay(new Date('2026-12-22T02:45:00Z'), defaultSettings, 10).problem).toBe('over'); // 20:45
    expect(resolvePickupTime('asap', new Date('2026-12-22T02:45:00Z'), defaultSettings, 10)).toEqual({
      ok: false,
      problem: 'over',
    });
    const xmasEve = pickupDay(new Date('2026-12-24T16:00:00Z'), defaultSettings, 10);
    expect(xmasEve).toMatchObject({ problem: 'holiday', holiday: 'Nochebuena', slots: [] });
  });

  it('una hora que no es de la lista no se acepta', () => {
    expect(resolvePickupTime('09:15', now, defaultSettings, 10)).toEqual({
      ok: false,
      problem: 'invalid_slot',
    });
  });

  it('aparece en el POS 40 min antes de recoger, o más si el pedido es grande', () => {
    expect(pickupPublishAt({ date: '2026-12-21', time: '12:00' }, defaultSettings).toISOString()).toBe(
      '2026-12-21T17:20:00.000Z',
    );
    expect(pickupPublishAt({ date: '2026-12-21', time: '12:00' }, defaultSettings, 45).toISOString()).toBe(
      '2026-12-21T17:00:00.000Z', // 45 + 15 = 60 min antes
    );
  });
});

describe('carrito', () => {
  const sel = { 'g-leche': ['avena'], 'g-fc': ['caliente'], 'g-jarabe': ['vainilla'] };

  it('pone el precio del POS y arma los modificadores con el grupo interno', () => {
    const cart = pricePickupCart(
      [
        { itemId: 'latte', qty: 2, choices: sel },
        { itemId: 'sandwich', qty: 1, choices: {} },
      ],
      menu,
      catalog,
    );
    if (!cart.ok) throw new Error(cart.errors.join(' '));
    expect(cart.totalCents).toBe(2 * 7000 + 9500);
    expect(cart.units).toBe(3);
    expect(cart.leadMinutes).toBe(20); // lleva sandwich
    expect(cart.lines[0]).toMatchObject({
      name: 'Latte',
      optionsLabel: 'Avena · Caliente · Vainilla',
      unitCents: 7000,
      lineCents: 14000,
    });
    expect(cart.lines[0]?.pos.modifiers.map((m) => m.itemId)).toEqual([
      'tolva',
      'avena',
      'caliente',
      'vainilla',
    ]);
  });

  it('falta frío o caliente', () => {
    const cart = pricePickupCart(
      [{ itemId: 'latte', qty: 1, choices: { 'g-leche': ['entera'] } }],
      menu,
      catalog,
    );
    expect(cart).toEqual({ ok: false, errors: ['A «Latte» le falta elegir temperatura.'] });
  });

  it('«N/A» de leche no se puede pedir en un latte', () => {
    const cart = pricePickupCart(
      [{ itemId: 'latte', qty: 1, choices: { ...sel, 'g-leche': ['na'] } }],
      menu,
      catalog,
    );
    expect(cart.ok).toBe(false);
  });

  it('lo agotado no se puede pedir', () => {
    const paused = withAvailability(read.menu, new Set(['vainilla']));
    const cart = pricePickupCart([{ itemId: 'latte', qty: 1, choices: sel }], paused, catalog);
    expect(cart).toEqual({ ok: false, errors: ['«Vainilla» (de Latte) se acabó por hoy.'] });
    const gone = withAvailability(read.menu, new Set(['sandwich']));
    expect(pricePickupCart([{ itemId: 'sandwich', qty: 1, choices: {} }], gone, catalog)).toEqual({
      ok: false,
      errors: ['«Sándwich» se acabó por hoy.'],
    });
  });

  it('productos sin datos del POS, desconocidos o de más', () => {
    expect(pricePickupCart([{ itemId: 'nada', qty: 1, choices: {} }], menu, catalog).ok).toBe(false);
    const many = pricePickupCart(
      [
        { itemId: 'sandwich', qty: 6, choices: {} },
        { itemId: 'sandwich', qty: 5, choices: {} },
      ],
      menu,
      catalog,
    );
    expect(many.ok).toBe(false);
  });

  it('valida lo que manda el cliente', () => {
    const ok = PickupInputSchema.safeParse({
      customer: { name: 'Ana', phone: '+52 81 1234 5678', email: 'ANA@correo.mx' },
      time: 'asap',
      lines: [{ itemId: 'latte', qty: 1, choices: sel }],
    });
    expect(ok.success && ok.data.customer).toEqual({
      name: 'Ana',
      phone: '8112345678',
      email: 'ana@correo.mx',
    });
    expect(PickupInputSchema.safeParse({ customer: {}, time: '9:00', lines: [] }).success).toBe(false);
  });
});

describe('al POS', () => {
  const cart = pricePickupCart(
    [{ itemId: 'latte', qty: 2, choices: { 'g-leche': ['avena'], 'g-fc': ['frio'], 'g-jarabe': [] } }],
    menu,
    catalog,
  );
  if (!cart.ok) throw new Error('carrito');
  const body = buildPickupPosOrder(
    {
      code: 'PU-7K3Q',
      polotabId: '11111111-2222-4333-8444-555555555555',
      customerName: 'Ana',
      customerPhone: '8112345678',
      notes: 'sin popote',
      date: '2026-12-21',
      time: '09:10',
      lines: cart.lines,
      totalCents: cart.totalCents,
      mpPaymentId: '123456',
    },
    defaultSettings.timezone,
  );

  it('para llevar, pagado completo con Mercado Pago, sin descuentos', () => {
    expect(body).toMatchObject({
      type: 'takeout',
      status: 'draft',
      externalOrderReference: 'PU-7K3Q',
      estimatedPickupAt: '2026-12-21T15:10:00.000Z',
      discounts: [],
      payments: [
        { paymentMethod: 'other', status: 'completed', totalAmount: 130, paymentAuthCode: '123456' },
      ],
    });
    expect(body.notes).toBe(
      'PICK-UP WEB · pagado · PU-7K3Q\nRecoge hoy a las 09:10 · Tel. 8112345678\nNota del cliente: sin popote',
    );
    expect(body.orderItems[0]).toMatchObject({
      itemId: 'latte',
      menuId: 'm-clasicas',
      priceId: 'pr-latte',
      quantity: 2,
    });
    expect(body.orderItems[0]?.orderItemModifiers).toHaveLength(3);
  });

  it('los ids son estables entre reintentos', () => {
    const again = buildPickupPosOrder(
      {
        code: 'PU-7K3Q',
        polotabId: '11111111-2222-4333-8444-555555555555',
        customerName: 'Ana',
        customerPhone: '8112345678',
        notes: '',
        date: '2026-12-21',
        time: '09:10',
        lines: cart.lines,
        totalCents: cart.totalCents,
        mpPaymentId: '123456',
      },
      defaultSettings.timezone,
    );
    expect(again.orderItems.map((l) => l.id)).toEqual(body.orderItems.map((l) => l.id));
  });

  it('refleja el POS: en preparación, listo y entregado; nunca regresa', () => {
    expect(pickupStatusFromPos({ status: 'in_progress', closed: false }, 'paid')).toBe('preparing');
    expect(pickupStatusFromPos({ status: 'waiting_for_pickup', closed: false }, 'preparing')).toBe('ready');
    expect(pickupStatusFromPos({ status: 'completed', closed: true }, 'ready')).toBe('completed');
    expect(pickupStatusFromPos({ status: 'in_progress', closed: false }, 'ready')).toBeNull();
    expect(pickupStatusFromPos({ status: 'completed', closed: true }, 'cancelled')).toBeNull();
  });

  it('la comanda terminada en el comandero (todos los productos) cuenta como lista', () => {
    const pos = (items: { status: string; completedAt?: string }[]) =>
      readPosOrder({ id: 'o', status: 'in_progress', orderItems: items });
    const done = pos([
      { status: 'completed' },
      { status: 'canceled' },
      { status: 'kitchen', completedAt: 'x' },
    ]);
    expect(done?.itemsDone).toBe(true);
    expect(pickupStatusFromPos(done ?? { status: '', closed: false }, 'preparing')).toBe('ready');
    expect(pickupStatusFromPos(done ?? { status: '', closed: false }, 'paid')).toBe('ready');
    const half = pos([{ status: 'completed' }, { status: 'kitchen' }]);
    expect(half?.itemsDone).toBe(false);
    expect(pickupStatusFromPos(half ?? { status: '', closed: false }, 'preparing')).toBeNull();
    expect(pos([])?.itemsDone).toBe(false);
    expect(pos([{ status: 'canceled' }])?.itemsDone).toBe(false);
  });
});
