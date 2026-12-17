import { describe, expect, it } from 'vitest';
import {
  buildPauseSnapshot,
  groupPausedProducts,
  type PauseSnapshot,
  parsePosPauses,
  pauseChangeMessage,
  pausedDigest,
  posMenuNames,
  untilLabel,
} from '../src';

const TZ = 'America/Monterrey';
// Jueves 17 de diciembre de 2026, 3:00 p. m. en Monterrey.
const now = new Date('2026-12-17T21:00:00Z');

const DRINKS = [
  'Cold Brew',
  'Cold Brew Latte',
  'Cold Brew Tonic',
  'Cold Brew Jamaica',
  'Cold Brew Lemonade',
  'Cinnamon Banana Latte',
  'Matcha Latte',
  'Chai Latte',
  'Latte',
];
const id = (name: string) => `id-${name.toLowerCase().replace(/ /g, '-')}`;
const MENU = [
  {
    id: 'menu-1',
    name: 'Bebidas',
    items: DRINKS.map((n) => ({
      id: id(n),
      name: n,
      modifierGroups: [
        {
          id: 'g-leche',
          name: 'Leche',
          modifierItems: ['Entera', 'Almendra'].map((m) => ({ id: id(m), name: m })),
        },
        { id: 'g-grano', name: 'Grano', modifierItems: [{ id: id('Decaf'), name: 'Decaf' }] },
      ],
    })),
  },
];
const menu = posMenuNames(MENU);
const pause = (name: string, until = '2027-12-31T23:59:00Z', type = 'item') => ({
  id: `p-${name}`,
  entityId: id(name),
  entityType: type,
  unavailableUntil: until,
});
const snap = (feed: unknown[], prev: PauseSnapshot | null = null, at = now) =>
  buildPauseSnapshot(parsePosPauses(feed, at), menu, prev, at);
const empty: PauseSnapshot = { entities: [], products: menu.products };
const COLD = ['Cold Brew', 'Cold Brew Latte', 'Cold Brew Tonic', 'Cold Brew Jamaica', 'Cold Brew Lemonade'];

describe('pausas del POS', () => {
  it('lee nombres del menú: productos y opciones con su grupo', () => {
    expect(menu.products.map((p) => p.name)).toEqual(DRINKS);
    expect(menu.names[id('Almendra')]).toBe('Almendra (Leche)');
    expect(menu.names[id('Decaf')]).toBe('Decaf (Grano)');
  });

  it('solo cuenta pausas vigentes', () => {
    const feed = [
      pause('Latte'),
      pause('Chai Latte', '2026-12-17T20:00:00Z'),
      { ...pause('Matcha Latte'), unavailableUntil: null },
    ];
    expect(parsePosPauses({ data: feed }, now).map((p) => p.id)).toEqual([id('Latte')]);
    expect(parsePosPauses('nada', now)).toEqual([]);
  });

  it('si se pausan todos los que dicen «Cold Brew», es un solo grupo', () => {
    const { groups, rest } = groupPausedProducts([...COLD, 'Matcha Latte'].map(id), menu.products);
    expect(groups).toEqual([{ label: 'Cold Brew', ids: COLD.map(id) }]);
    expect(rest).toEqual([id('Matcha Latte')]);
    // Con uno sin pausar ya no se agrupa.
    expect(groupPausedProducts(COLD.slice(1).map(id), menu.products).groups).toEqual([]);
  });

  it('aviso de lo nuevo: el grupo, la opción que se acabó y hasta cuándo', () => {
    const curr = snap([...COLD.map((n) => pause(n)), pause('Almendra', '2026-12-18T03:00:00Z')]);
    expect(pauseChangeMessage(empty, curr, now, TZ)).toBe(
      [
        '⏸️ Pausado en el POS:',
        '• Sin Cold Brew (pausaron sus 5 productos)',
        '• Almendra (Leche) · hasta las 9:00 p.m.',
      ].join('\n'),
    );
  });

  it('pausar el último que faltaba avisa el grupo completo; quitar pausas avisa «disponible»', () => {
    const before = snap(COLD.slice(0, 4).map((n) => pause(n)));
    const after = snap(
      COLD.map((n) => pause(n)),
      before,
    );
    expect(pauseChangeMessage(before, after, now, TZ)).toBe(
      '⏸️ Pausado en el POS:\n• Sin Cold Brew (pausaron sus 5 productos)',
    );
    expect(after.entities[0]?.since).toBe(before.entities[0]?.since);
    const later = new Date(now.getTime() + 3600_000);
    const back = snap([pause('Decaf')], after, later);
    expect(pauseChangeMessage(after, back, later, TZ)).toBe(
      '⏸️ Pausado en el POS:\n• Decaf (Grano)\n\n▶️ Disponible otra vez en el POS: Cold Brew (5 productos)',
    );
    expect(pauseChangeMessage(back, back, later, TZ)).toBeNull();
  });

  it('hasta cuándo', () => {
    expect(untilLabel('2026-12-18T03:00:00Z', now, TZ)).toBe('hasta las 9:00 p.m.');
    expect(untilLabel('2026-12-18T15:00:00Z', now, TZ)).toBe('hasta el vie 18 dic, 9:00 a.m.');
    expect(untilLabel('2027-12-31T23:59:00Z', now, TZ)).toBe('');
  });

  it('resumen de la mañana con lo que sigue pausado', () => {
    const s = snap([...COLD.map((n) => pause(n)), pause('Decaf'), pause('Matcha Latte')]);
    expect(pausedDigest(s, now, TZ)).toBe(
      [
        '⏸️ Sigue pausado en el POS (si ya llegó, quítale la pausa):',
        '• Sin Cold Brew (pausaron sus 5 productos)',
        '• Decaf (Grano)',
        '• Matcha Latte',
      ].join('\n'),
    );
    expect(pausedDigest(empty, now, TZ)).toBeNull();
    expect(pausedDigest(null, now, TZ)).toBeNull();
  });
});
