import { describe, expect, it } from 'vitest';
import { buildPublicMenu, describeMenuShape, pausedIds, withAvailability } from '../src/publicMenu';

const CH = 'chan-pos';
const now = new Date('2026-12-17T16:00:00Z');
const price = (amount: number, extra: Record<string, unknown> = {}) => ({
  id: `p-${amount}`,
  amount,
  ...extra,
});

const raw = [
  {
    id: 'm-cafe',
    name: 'Café caliente',
    items: [
      {
        id: 'latte',
        name: 'Latte',
        prices: [price(65)],
        modifierGroups: [
          {
            id: 'g-leche',
            name: 'Tipo de leche',
            modifierItems: [
              { id: 'entera', name: 'Entera', prices: [price(0)] },
              { id: 'almendra', name: 'Almendra', prices: [price(12)] },
            ],
          },
          // Ajuste interno del POS: una sola opción gratis.
          {
            id: 'g-tolva',
            name: 'Tolva',
            modifierItems: [{ id: 'tolva1', name: 'Tolva 1', prices: [price(0)] }],
          },
        ],
      },
      { id: 'interno', name: 'Vaso extra', prices: [] },
      {
        id: 'americano',
        name: 'Americano',
        prices: [price(50, { contextId: 's-ch' }), price(60, { contextId: 's-gr' })],
      },
    ],
  },
  {
    id: 'm-cafe-2',
    name: 'café caliente',
    items: [{ id: 'espresso', name: 'Espresso', prices: [price(40)] }],
  },
  { id: 'm-vacio', name: 'Vacío', items: [] },
  { id: 'm-cb', name: 'Cold brew', items: [{ id: 'latte', name: 'Latte repetido', prices: [price(1)] }] },
];

describe('buildPublicMenu', () => {
  const menu = buildPublicMenu(raw, CH, now);

  it('arma secciones con productos con precio, juntando las del mismo nombre', () => {
    expect(menu?.menuAt).toBe(now.toISOString());
    expect(menu?.sections.map((s) => s.name)).toEqual(['Café caliente']);
    expect(menu?.sections[0]?.items.map((i) => i.name)).toEqual(['Latte', 'Americano', 'Espresso']);
  });

  it('usa el precio del canal y marca «desde» cuando hay precios por tamaño', () => {
    const [latte, americano] = menu?.sections[0]?.items ?? [];
    expect(latte).toMatchObject({ priceCents: 6500, fromPrice: false, available: true });
    expect(americano).toMatchObject({ priceCents: 5000, fromPrice: true });
  });

  it('muestra los grupos con opciones y omite los ajustes internos de una sola opción', () => {
    const latte = menu?.sections[0]?.items[0];
    expect(latte?.groups).toEqual([
      {
        id: 'g-leche',
        name: 'Tipo de leche',
        choices: [
          { id: 'entera', name: 'Entera', priceCents: 0, available: true },
          { id: 'almendra', name: 'Almendra', priceCents: 1200, available: true },
        ],
      },
    ]);
  });

  it('toma el detalle del grupo del menú si el producto solo trae el id', () => {
    const m = buildPublicMenu(
      [
        {
          id: 'm',
          name: 'Bebidas',
          modifierGroups: [
            {
              id: 'g',
              name: 'Jarabe',
              modifierItems: [
                { id: 'a', name: 'Vainilla', prices: [price(10)] },
                { id: 'b', name: 'Caramelo', prices: [price(10)] },
              ],
            },
          ],
          items: [{ id: 'x', name: 'Frappé', prices: [price(70)], modifierGroups: [{ id: 'g' }] }],
        },
      ],
      CH,
      now,
    );
    expect(m?.sections[0]?.items[0]?.groups[0]?.choices.map((c) => c.name)).toEqual(['Vainilla', 'Caramelo']);
  });

  it('ignora precios de otros canales y los borrados', () => {
    const m = buildPublicMenu(
      [
        {
          id: 'm',
          name: 'Pan',
          items: [
            {
              id: 'x',
              name: 'Concha',
              prices: [
                price(30, { channelId: 'otro' }),
                price(28, { channelId: CH }),
                price(5, { deletedAt: 'x' }),
              ],
            },
          ],
        },
      ],
      CH,
      now,
    );
    expect(m?.sections[0]?.items[0]).toMatchObject({ priceCents: 2800, fromPrice: false });
  });

  it('regresa null si no es un menú o no hay nada con precio', () => {
    expect(buildPublicMenu({ error: 'x' }, CH, now)).toBeNull();
    expect(buildPublicMenu([{ id: 'm', items: [{ id: 'a', name: 'A' }] }], CH, now)).toBeNull();
  });
});

describe('disponibilidad', () => {
  const snapshot = {
    products: [],
    entities: [
      { id: 'latte', type: 'item' as const, name: 'Latte', until: '2026-12-18T06:00:00Z', since: '' },
      { id: 'almendra', type: 'item' as const, name: 'Almendra', until: '2026-12-18T06:00:00Z', since: '' },
      { id: 'espresso', type: 'item' as const, name: 'Espresso', until: '2026-12-17T15:00:00Z', since: '' },
    ],
  };

  it('solo cuenta las pausas vigentes', () => {
    expect([...pausedIds(snapshot, now)].sort()).toEqual(['almendra', 'latte']);
    expect(pausedIds(null, now).size).toBe(0);
  });

  it('apaga productos y opciones pausados', () => {
    const menu = buildPublicMenu(raw, CH, now);
    if (!menu) throw new Error('sin menú');
    const items = withAvailability(menu, pausedIds(snapshot, now)).sections[0]?.items ?? [];
    expect(items.map((i) => [i.id, i.available])).toEqual([
      ['latte', false],
      ['americano', true],
      ['espresso', true],
    ]);
    expect(items[0]?.groups[0]?.choices.map((c) => c.available)).toEqual([true, false]);
    // No cambia el menú guardado.
    expect(menu.sections[0]?.items[0]?.available).toBe(true);
  });
});

describe('nombres en otros campos', () => {
  it('lee title, displayName o el nombre dentro de item', () => {
    const m = buildPublicMenu(
      [
        {
          id: 'm',
          title: 'Bebidas',
          items: [
            { id: 'a', title: 'Latte', prices: [price(65)] },
            { id: 'b', displayName: 'Mocha', prices: [price(70)] },
            { id: 'c', item: { id: 'c', name: 'Chai' }, prices: [price(60)] },
          ],
        },
      ],
      CH,
      now,
    );
    expect(m?.sections[0]?.name).toBe('Bebidas');
    expect(m?.sections[0]?.items.map((i) => i.name)).toEqual(['Latte', 'Mocha', 'Chai']);
  });
});

describe('describeMenuShape', () => {
  it('cuenta lo que entra y lo que no, y lista los campos', () => {
    const text = describeMenuShape(raw, CH);
    expect(text).toContain('Menús del canal: 4.');
    expect(text).toContain('• «Café caliente»: 3 productos.');
    expect(text).toContain(
      'Productos que entran al menú digital: 4. Sin nombre: 0. Sin precio en el canal: 1.',
    );
    expect(text).toContain('Campos de un producto: id, name, prices, modifierGroups.');
    expect(text).toContain('Campos de un precio: id, amount.');
  });

  it('dice qué llegó si no es una lista', () => {
    expect(describeMenuShape({ data: [] }, CH)).toBe('PoloTab no mandó una lista de menús (llegó: data).');
  });
});
