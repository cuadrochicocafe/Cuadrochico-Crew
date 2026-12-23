import { describe, expect, it } from 'vitest';
import {
  appParams,
  type CostItem,
  type CostRecipe,
  convertQty,
  costNumMx,
  marginReport,
  mergeCostParams,
  packagingFor,
  parseCatalogCosts,
  parseCatalogParams,
  type RecipeCost,
  recipeCosts,
} from '../src';

const params = mergeCostParams({ fixed: 1, packaging: { llevar_caliente: 3, llevar_frio: 4, barra: 0.5 } });

const leche: CostItem = { name: 'Leche', price: 30, qty: 1, unit: 'l' };
const cafe: CostItem = { name: 'Café en grano', price: 400, qty: 1, unit: 'kg' };

const latte: CostRecipe = {
  nombre: 'Latte',
  cat: 'Menú',
  temp: 'caliente',
  filas: [
    { n: 'Café en grano', c: '18', u: 'g' },
    { n: 'Leche', c: '200', u: 'ml' },
  ],
};

describe('costo de recetas (como la Calculadora)', () => {
  it('suma insumos con conversión de unidades, envase y costo fijo', () => {
    const [r] = recipeCosts({ appCosts: [leche, cafe], catalogCosts: [], recipes: [latte], params });
    // 18 g × $0.40 = 7.20; 200 ml × $0.03 = 6.00; envase caliente 3; fijo 1 → 17.20
    expect(r).toMatchObject({
      key: 'latte',
      name: 'Latte',
      cents: 1720,
      ingredientsCents: 1320,
      missing: [],
    });
  });

  it('los precios de la app ganan a los del catálogo, y el catálogo llena lo que falta', () => {
    const [r] = recipeCosts({
      appCosts: [{ ...leche, price: 40 }],
      catalogCosts: [leche, cafe],
      recipes: [latte],
      params: mergeCostParams(),
    });
    expect(r?.ingredientsCents).toBe(720 + 800);
  });

  it('marca lo que no tiene precio o tiene una unidad que no se convierte; agua y hielo son gratis', () => {
    const [r] = recipeCosts({
      appCosts: [cafe, { name: 'Vaso', price: 2, qty: 1, unit: 'pza' }],
      catalogCosts: [],
      recipes: [
        {
          nombre: 'Americano',
          filas: [
            { n: 'Café en grano', c: '18', u: 'g' },
            { n: 'Agua', c: '250', u: 'ml' },
            { n: 'Hielo', c: '100', u: 'g' },
            { n: 'Vaso', c: '10', u: 'g' },
            { n: 'Jarabe raro', c: '10', u: 'ml' },
          ],
        },
      ],
      params: mergeCostParams(),
    });
    expect(r?.ingredientsCents).toBe(720);
    expect(r?.missing).toEqual(['Vaso (unidad distinta)', 'Jarabe raro']);
  });

  it('costea preparados en cascada (por lo que rinde la tanda) y avisa si uno está incompleto', () => {
    const recipes: CostRecipe[] = [
      {
        nombre: 'Concentrado de vainilla',
        cat: 'Preparado',
        rinde: { c: '500', u: 'ml' },
        filas: [{ n: 'Azúcar', c: '500', u: 'g' }],
      },
      {
        nombre: 'Foam de vainilla',
        cat: 'Preparado',
        rinde: { c: '1', u: 'l' },
        filas: [
          { n: 'Concentrado de vainilla', c: '100', u: 'ml' },
          { n: 'Leche', c: '900', u: 'ml' },
        ],
      },
      { nombre: 'Cold brew vainilla', soloBarra: true, filas: [{ n: 'Foam de vainilla', c: '50', u: 'ml' }] },
      { nombre: 'Con raro', filas: [{ n: 'Foam raro', c: '50', u: 'ml' }] },
      {
        nombre: 'Foam raro',
        cat: 'Preparado',
        rinde: { c: '100', u: 'ml' },
        filas: [{ n: 'Nada', c: '1', u: 'g' }],
      },
    ];
    const out = recipeCosts({
      appCosts: [leche, { name: 'Azúcar', price: 25, qty: 1, unit: 'kg' }],
      catalogCosts: [],
      recipes,
      params,
    });
    // Concentrado: 500 g × 0.025 = 12.50 por 500 ml. Foam: 100 ml × 0.025 + 900 ml × 0.03 = 29.50 por litro.
    // 50 ml de foam = 1.475; solo barra 0.5; fijo 1 → 2.975
    expect(out.map((r) => r.name)).toEqual(['Cold brew vainilla', 'Con raro']);
    expect(out[0]).toMatchObject({ cents: 298, missing: [] });
    expect(out[1]?.missing).toEqual(['Foam raro']);
  });

  it('un preparado que se lleva a sí mismo o un ciclo no truena', () => {
    const out = recipeCosts({
      appCosts: [],
      catalogCosts: [],
      recipes: [
        { nombre: 'A', cat: 'Preparado', rinde: { c: '1', u: 'l' }, filas: [{ n: 'B', c: '1', u: 'l' }] },
        { nombre: 'B', cat: 'Preparado', rinde: { c: '1', u: 'l' }, filas: [{ n: 'A', c: '1', u: 'l' }] },
        { nombre: 'Bebida', filas: [{ n: 'A', c: '100', u: 'ml' }] },
      ],
      params: mergeCostParams(),
    });
    expect(out).toHaveLength(1);
  });

  it('usa el precio escrito en la fila si el ingrediente no tiene costo', () => {
    const [r] = recipeCosts({
      appCosts: [],
      catalogCosts: [],
      recipes: [{ nombre: 'Matcha', filas: [{ n: 'Matcha', c: '3', u: 'g', p: '600', pc: '100', pu: 'g' }] }],
      params: mergeCostParams(),
    });
    expect(r?.cents).toBe(1800);
  });

  it('elige el envase como la app', () => {
    expect(packagingFor({ nombre: 'x', temp: 'fria' }, params)).toBe(4);
    expect(packagingFor({ nombre: 'x', temp: 'ambas' }, params)).toBe(4);
    expect(packagingFor({ nombre: 'x', serv: 'llevar_frio' }, params)).toBe(4);
    expect(packagingFor({ nombre: 'x', serv: 'barra' }, params)).toBe(0.5);
    expect(packagingFor({ nombre: 'x' }, params)).toBe(3);
  });

  it('convierte unidades y no mezcla piezas con peso', () => {
    expect(convertQty(1, 'kg', 'g')).toBe(1000);
    expect(convertQty(250, 'ml', 'l')).toBe(0.25);
    expect(convertQty(10, 'g', 'ml')).toBe(10);
    expect(convertQty(1, 'pza', 'g')).toBeNull();
    expect(convertQty(2, 'piezas', 'pza')).toBe(2);
  });
});

describe('catálogo y ajustes de costeo', () => {
  it('lee la pestaña de costos y la de parámetros', () => {
    const csv =
      'Costos,,,\n\nIngrediente,Precio de compra,Cantidad que trae,Unidad\nLeche,"$1,250.00",12,L\nSin precio,,1,g\n';
    expect(parseCatalogCosts(csv)).toEqual([{ name: 'Leche', price: 1250, qty: 12, unit: 'l' }]);
    const p =
      'Parámetro,Valor\nIVA,16%\nCosto fijo por bebida,"2,5"\nEnvase para llevar (caliente),3\nEnvase para llevar (frío),4\n';
    expect(parseCatalogParams(p)).toEqual({
      iva: 16,
      fixed: 2.5,
      packaging: { llevar_caliente: 3, llevar_frio: 4 },
    });
    expect(costNumMx('$1,250.50')).toBe(1250.5);
  });

  it('junta predeterminado, catálogo y lo de la app, en ese orden', () => {
    const p = mergeCostParams(
      { fixed: 2, packaging: { barra: 1 } },
      appParams({ fijo: 3, envases: { llevar_frio: '5' } }),
    );
    expect(p).toEqual({ iva: 16, fixed: 3, packaging: { llevar_caliente: 0, llevar_frio: 5, barra: 1 } });
  });
});

describe('margen de lo vendido', () => {
  const recipes: RecipeCost[] = [
    { key: 'latte', name: 'Latte', cents: 2000, ingredientsCents: 1500, missing: [] },
    { key: 'americano', name: 'Americano', cents: 1000, ingredientsCents: 800, missing: [] },
    { key: 'shot extra', name: 'Shot extra', cents: 900, ingredientsCents: 700, missing: [] },
    { key: 'pan de elote', name: 'Pan de elote', cents: 3000, ingredientsCents: 3000, missing: ['Elote'] },
  ];

  it('liga por nombre o a mano, quita el IVA y suma las opciones ligadas', () => {
    const r = marginReport({
      items: [
        { itemId: 'L', name: 'latte', qty: 10, cents: 11600 },
        { itemId: 'A', name: 'Americano caliente', qty: 2, cents: 11600 },
        { itemId: 'M', name: 'Taza', qty: 1, cents: 25000 },
        { itemId: 'X', name: 'Producto sin receta', qty: 3, cents: 3000 },
      ],
      mods: [
        { parentId: 'L', itemId: 'S', name: 'Shot extra', qty: 2 },
        { parentId: 'L', itemId: 'V', name: 'Sin azúcar', qty: 5 },
      ],
      recipes,
      links: [
        { itemId: 'A', kind: 'item', recipeKey: 'americano' },
        { itemId: 'M', kind: 'item', recipeKey: '' },
      ],
      iva: 16,
    });
    const latte = r.rows.find((x) => x.itemId === 'L');
    // Venta sin IVA 10000; costo 10 × 2000 + 2 shots × 700 = 21400
    expect(latte).toMatchObject({
      netCents: 10000,
      costCents: 21400,
      marginCents: -11400,
      recipe: { key: 'latte', manual: false },
    });
    expect(r.rows.find((x) => x.itemId === 'A')).toMatchObject({ costCents: 2000, recipe: { manual: true } });
    expect(r.rows.find((x) => x.itemId === 'M')).toMatchObject({ skip: true, costCents: null });
    expect(r.rows.find((x) => x.itemId === 'X')).toMatchObject({ recipe: null, skip: false });
    expect(r.mods).toEqual([
      { itemId: 'V', name: 'Sin azúcar', qty: 5, recipe: null, skip: false, unitCostCents: null },
      {
        itemId: 'S',
        name: 'Shot extra',
        qty: 2,
        recipe: { key: 'shot extra', name: 'Shot extra', manual: false },
        skip: false,
        unitCostCents: 700,
      },
    ]);
    // Cubierto: latte + americano = 23200 de 51200
    expect(r.totals).toEqual({
      netCents: 20000,
      costCents: 23400,
      marginCents: -3400,
      marginPct: -17,
      coveredPct: 45.3,
    });
  });

  it('una venta sin importe no da margen, pero sí costo', () => {
    const r = marginReport({
      items: [{ itemId: 'L', name: 'Latte', qty: 1, cents: null }],
      mods: [],
      recipes,
      links: [],
      iva: 16,
    });
    expect(r.rows[0]).toMatchObject({ costCents: 2000, marginCents: null, class: null });
    expect(r.matrix).toBeNull();
  });

  it('clasifica en estrella, caballo, rompecabezas y perro', () => {
    const rs: RecipeCost[] = ['a', 'b', 'c', 'd'].map((k) => ({
      key: k,
      name: k,
      cents: 0,
      ingredientsCents: 0,
      missing: [],
    }));
    // Sin IVA para que las cuentas sean directas. Margen por pieza: a 50, b 10, c 60, d 5.
    const r = marginReport({
      items: [
        { itemId: 'a', name: 'a', qty: 100, cents: 5000 },
        { itemId: 'b', name: 'b', qty: 100, cents: 1000 },
        { itemId: 'c', name: 'c', qty: 10, cents: 600 },
        { itemId: 'd', name: 'd', qty: 10, cents: 50 },
      ],
      mods: [],
      recipes: rs,
      links: [],
      iva: 0,
    });
    const cls = Object.fromEntries(r.rows.map((x) => [x.itemId, x.class]));
    expect(cls).toEqual({ a: 'star', b: 'plowhorse', c: 'puzzle', d: 'dog' });
    // 70 % de 220/4 = 38.5 piezas; margen promedio ponderado 6650/220 = 30.2
    expect(r.matrix).toEqual({ minQty: 38.5, avgMarginCents: 30 });
  });
});
