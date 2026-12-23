import { describe, expect, it } from 'vitest';
import {
  type MarginDashboard,
  type MarginRow,
  numbersIdeas,
  type SalesDashboard,
  weeklyNumbersText,
} from '../src';

const sales: SalesDashboard = {
  from: '2026-12-14',
  to: '2026-12-20',
  days: 7,
  totals: { cents: 2_200_000, tickets: 400 },
  prev: { cents: 2_000_000, tickets: 400 },
  byDay: [],
  heat: [],
  top: [
    { name: 'Latte', qty: 120, cents: 696000 },
    { name: 'Americano', qty: 80, cents: 360000 },
  ],
  mods: [],
  pay: [],
  withLines: 400,
  firstDay: '2026-11-01',
  historyDone: true,
};

const row = (over: Partial<MarginRow>): MarginRow => ({
  itemId: over.name ?? 'x',
  name: 'x',
  qty: 10,
  salesCents: 10000,
  netCents: 8621,
  unitCostCents: 300,
  costCents: 3000,
  marginCents: 5621,
  marginPct: 65.2,
  recipe: { key: 'x', name: 'x', manual: false },
  skip: false,
  missing: [],
  class: null,
  ...over,
});

const margin: MarginDashboard = {
  from: '2026-12-14',
  to: '2026-12-20',
  days: 7,
  iva: 16,
  rows: [
    row({ name: 'Latte', qty: 120, class: 'plowhorse', marginPct: 40 }),
    row({ name: 'Matcha', qty: 4, class: 'puzzle', marginCents: 20000 }),
    row({ name: 'Chai', qty: 2, class: 'dog' }),
    row({ name: 'Sin liga', qty: 5, recipe: null, class: null }),
  ],
  mods: [],
  totals: {
    netCents: 1_896_552,
    costCents: 600_000,
    marginCents: 1_296_552,
    marginPct: 68.4,
    coveredPct: 90,
  },
  matrix: { minQty: 20, avgMarginCents: 2000 },
  recipes: [],
};

describe('números de la semana', () => {
  it('ideas: subir el caballo más vendido, promover el rompecabezas y revisar el perro', () => {
    const ideas = numbersIdeas(margin);
    // $5 sin IVA (4.31) × 120 × 30/7 = 2216.5 → ~$2,220
    expect(ideas[0]).toMatch(
      /«Latte» se vende mucho pero deja poco \(40 % de margen\)\. Con \$5 más, al mes dejaría ~\$2,220(\.00)? más/,
    );
    expect(ideas[1]).toMatch(/«Matcha» deja \$50(\.00)? por pieza/);
    expect(ideas[2]).toMatch(/«Chai» vendió 2/);
  });

  it('sin caballos ni perros sugiere ligar recetas', () => {
    const ideas = numbersIdeas({ ...margin, rows: margin.rows.filter((r) => !r.class) });
    expect(ideas).toEqual([expect.stringMatching(/^1 producto vendido no tiene receta ligada/)]);
  });

  it('arma el texto con ventas, margen, lo más vendido e ideas', () => {
    const t = weeklyNumbersText(sales, margin);
    expect(t).toMatch(/^📊 Números de la semana \(lun 14 dic a dom 20 dic\)/);
    expect(t).toContain('↑ 10 % vs. la semana anterior');
    expect(t).toContain('Tickets: 400 (igual que la semana anterior)');
    expect(t).toContain('Margen bruto: 68.4 %');
    expect(t).toContain('1. Latte · 120');
    expect(t).toContain('Ideas:');
    expect(weeklyNumbersText({ ...sales, totals: { cents: 0, tickets: 0 }, top: [] }, null)).toContain(
      'No hubo ventas completadas',
    );
  });
});
