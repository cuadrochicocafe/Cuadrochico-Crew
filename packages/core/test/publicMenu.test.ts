import { describe, expect, it } from 'vitest';
import {
  buildPublicMenu,
  customerChoices,
  defaultSelection,
  describeMenuShape,
  missingGroups,
  type PublicItem,
  pausedIds,
  selectionTotal,
  toggleChoice,
  withAvailability,
} from '../src/publicMenu';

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
        min: 1,
        max: 1,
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

describe('secciones ocultas', () => {
  it('quita Pan de Pan, galletas, merch, extras y queso crema (sin importar acentos ni mayúsculas)', () => {
    const sec = (name: string, item: string) => ({
      id: name,
      name,
      items: [{ id: item, name: item, prices: [price(50)] }],
    });
    const m = buildPublicMenu(
      [
        sec('Café', 'Latte'),
        sec('PAN DE PAN', 'Concha'),
        sec('Galletas', 'Galleta de avena'),
        sec('Merch', 'Taza'),
        sec('Extras', 'Shot extra'),
        sec('Queso Crema', 'Queso crema de chipotle'),
        { id: 'x', name: 'Comida', items: [{ id: 'p', name: 'Pan de Pan · Baguette', prices: [price(40)] }] },
      ],
      CH,
      now,
    );
    expect(m?.sections.map((s) => s.name)).toEqual(['Café']);
  });

  it('también al servir un menú guardado antes', () => {
    const saved = { menuAt: '', sections: [{ id: 'm', name: 'Merch', items: [] }] };
    expect(withAvailability(saved, new Set()).sections).toEqual([]);
  });
});

describe('«N/A» en leches', () => {
  const leche = {
    id: 'g-leche',
    name: 'Leches',
    modifierItems: [
      { id: 'na', name: 'N/A', prices: [price(0)] },
      { id: 'entera', name: 'Entera', prices: [price(0)] },
      { id: 'avena', name: 'Avena', prices: [price(12)] },
    ],
  };
  const menu = buildPublicMenu(
    [
      {
        id: 'm',
        name: 'Café',
        items: [
          { id: 'latte', name: 'Latte', prices: [price(65)], modifierGroups: [leche] },
          { id: 'matcha', name: 'Matcha Latte', prices: [price(75)], modifierGroups: [leche] },
          { id: 'capu', name: 'Capuchino', prices: [price(60)], modifierGroups: [leche] },
          { id: 'ame', name: 'Americano', prices: [price(50)], modifierGroups: [leche] },
        ],
      },
    ],
    CH,
    now,
  );
  const choices = (id: string) =>
    menu?.sections[0]?.items.find((i) => i.id === id)?.groups[0]?.choices.map((c) => c.name);

  it('no sale en los lattes ni en las demás bebidas con leche', () => {
    expect(choices('latte')).toEqual(['Entera', 'Avena']);
    expect(choices('matcha')).toEqual(['Entera', 'Avena']);
    expect(choices('capu')).toEqual(['Entera', 'Avena']);
  });

  it('en el americano sale como «Sin leche»', () => {
    expect(choices('ame')).toEqual(['Sin leche', 'Entera', 'Avena']);
  });

  it('también se limpia en un menú guardado antes', () => {
    const g = {
      id: 'g',
      name: 'Leche',
      min: 1,
      max: 1,
      choices: [
        { id: 'na', name: 'n/a', priceCents: 0, available: true },
        { id: 'e', name: 'Entera', priceCents: 0, available: true },
      ],
    };
    const item = (id: string, name: string) => ({
      id,
      name,
      priceCents: 1,
      fromPrice: false,
      available: true,
      groups: [g],
    });
    const saved = {
      menuAt: '',
      sections: [{ id: 's', name: 'Café', items: [item('l', 'Latte'), item('a', 'Americano')] }],
    };
    const out = withAvailability(saved, new Set());
    expect(out.sections[0]?.items[0]?.groups[0]?.choices.map((c) => c.name)).toEqual(['Entera']);
    expect(out.sections[0]?.items[1]?.groups[0]?.choices.map((c) => c.name)).toEqual(['Sin leche', 'Entera']);
  });

  it('no toca otros grupos aunque alguna opción se llame parecido', () => {
    const tam = [{ id: 'na', name: 'NA', priceCents: 0, available: true }];
    expect(customerChoices('Latte', 'Tamaño', tam)).toEqual(tam);
  });
});

describe('límites de los grupos', () => {
  const groupWith = (extra: Record<string, unknown>, prices: number[]) =>
    buildPublicMenu(
      [
        {
          id: 'm',
          name: 'Bebidas',
          items: [
            {
              id: 'x',
              name: 'Latte',
              prices: [price(60)],
              modifierGroups: [
                {
                  id: 'g',
                  name: 'Jarabe',
                  ...extra,
                  modifierItems: prices.map((a, i) => ({ id: `c${i}`, name: `Op ${i}`, prices: [price(a)] })),
                },
              ],
            },
          ],
        },
      ],
      CH,
      now,
    )?.sections[0]?.items[0]?.groups[0];

  it('usa los del POS si vienen', () => {
    expect(groupWith({ minSelections: 0, maxSelections: 3 }, [10, 10, 10, 10])).toMatchObject({
      min: 0,
      max: 3,
    });
    expect(groupWith({ required: true }, [10, 10])).toMatchObject({ min: 1, max: 1 });
  });

  it('si no vienen: una sola; obligatoria si hay una sin costo', () => {
    expect(groupWith({}, [0, 12])).toMatchObject({ min: 1, max: 1 });
    expect(groupWith({}, [10, 10])).toMatchObject({ min: 0, max: 1 });
  });
});

describe('armar la bebida', () => {
  const item: PublicItem = {
    id: 'latte',
    name: 'Latte',
    priceCents: 6500,
    fromPrice: false,
    available: true,
    groups: [
      {
        id: 'leche',
        name: 'Leche',
        min: 1,
        max: 1,
        choices: [
          { id: 'entera', name: 'Entera', priceCents: 0, available: true },
          { id: 'almendra', name: 'Almendra', priceCents: 1200, available: false },
          { id: 'avena', name: 'Avena', priceCents: 1200, available: true },
        ],
      },
      {
        id: 'jarabe',
        name: 'Jarabe',
        min: 0,
        max: 2,
        choices: [
          { id: 'vainilla', name: 'Vainilla', priceCents: 1000, available: true },
          { id: 'caramelo', name: 'Caramelo', priceCents: 1000, available: true },
          { id: 'avellana', name: 'Avellana', priceCents: 1000, available: true },
        ],
      },
    ],
  };

  it('empieza con la opción sin costo en lo obligatorio', () => {
    const sel = defaultSelection(item);
    expect(sel).toEqual({ leche: ['entera'], jarabe: [] });
    expect(selectionTotal(item, sel)).toBe(6500);
    expect(missingGroups(item, sel)).toEqual([]);
  });

  it('cambia la leche, no deja elegir lo agotado ni quitar lo obligatorio', () => {
    let sel = defaultSelection(item);
    sel = toggleChoice(item, sel, 'leche', 'almendra');
    expect(sel.leche).toEqual(['entera']);
    sel = toggleChoice(item, sel, 'leche', 'avena');
    expect(sel.leche).toEqual(['avena']);
    sel = toggleChoice(item, sel, 'leche', 'avena');
    expect(sel.leche).toEqual(['avena']);
    expect(selectionTotal(item, sel)).toBe(7700);
  });

  it('agrega jarabes hasta el máximo y los quita', () => {
    let sel = defaultSelection(item);
    for (const id of ['vainilla', 'caramelo', 'avellana']) sel = toggleChoice(item, sel, 'jarabe', id);
    expect(sel.jarabe).toEqual(['vainilla', 'caramelo']);
    expect(selectionTotal(item, sel)).toBe(8500);
    sel = toggleChoice(item, sel, 'jarabe', 'vainilla');
    expect(sel.jarabe).toEqual(['caramelo']);
  });

  it('avisa si un grupo obligatorio quedó sin opción', () => {
    const [leche] = item.groups;
    if (!leche) throw new Error('sin grupo');
    const agotado = {
      ...item,
      groups: [{ ...leche, choices: leche.choices.map((c) => ({ ...c, available: false })) }],
    };
    expect(missingGroups(agotado, defaultSelection(agotado))).toEqual(['Leche']);
  });
});
