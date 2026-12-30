/**
 * Números, etapa 2: costo de cada receta (igual que la Calculadora de la app del equipo) y margen de lo que se
 * vende en el POS. Las cuentas son las de `Logic` en `index.html`: insumos con conversión de unidades, preparados
 * en cascada (costo de la tanda entre lo que rinde), agua y hielo gratis, envase para llevar y costo fijo.
 * Todo en pesos con decimales mientras se calcula; al final, centavos enteros.
 */
import { parseCsv, teamKey } from './team';

// ---------- Números y tablas como los lee la app

/** `Logic.num`: acepta coma decimal. */
export function costNum(x: unknown): number | null {
  if (x === '' || x === null || x === undefined) return null;
  const n = Number(String(x).replace(',', '.'));
  return Number.isNaN(n) ? null : n;
}

/** `Logic.numMx`: «$1,250.50», «12,5», «16%». */
export function costNumMx(x: unknown): number | null {
  if (x === '' || x === null || x === undefined) return null;
  let v = String(x).replace(/[$%\s]/g, '');
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(v)) v = v.replace(/,/g, '');
  else if (/^\d+,\d+$/.test(v)) v = v.replace(',', '.');
  if (v === '') return null;
  const n = Number(v);
  return Number.isNaN(n) ? null : n;
}

/** `Logic.tablaCsv`: filas como objetos desde el encabezado que empieza con `first` (claves sin acentos). */
export function csvTable(csv: string, first: string): Record<string, string>[] {
  const rows = parseCsv(csv);
  const key = teamKey(first);
  const h = rows.findIndex((r) => teamKey(r[0] ?? '') === key);
  if (h < 0) return [];
  const head = (rows[h] ?? []).map((c) => teamKey(c));
  return rows
    .slice(h + 1)
    .filter((r) => (r[0] ?? '').trim())
    .map((r) => {
      const o: Record<string, string> = {};
      head.forEach((k, i) => {
        if (k) o[k] = String(r[i] ?? '').trim();
      });
      return o;
    });
}

// ---------- Datos de costeo

/** Precio de compra: `price` pesos por `qty` `unit`. */
export interface CostItem {
  name: string;
  price: number;
  qty: number;
  unit: string;
}

export interface CostParams {
  /** IVA en %: los precios del POS lo incluyen y el margen se calcula sin él. */
  iva: number;
  /** Costo fijo por bebida, en pesos. */
  fixed: number;
  packaging: { llevar_caliente: number; llevar_frio: number; barra: number };
}

export const DEFAULT_COST_PARAMS: CostParams = {
  iva: 16,
  fixed: 0,
  packaging: { llevar_caliente: 0, llevar_frio: 0, barra: 0 },
};

/** Pestaña «Costos de ingredientes» del catálogo (`Logic.parseCostosIng`). */
export function parseCatalogCosts(csv: string): CostItem[] {
  return csvTable(csv, 'Ingrediente')
    .map((o) => ({
      name: o.ingrediente ?? '',
      price: costNumMx(o['precio de compra']) ?? 0,
      qty: costNumMx(o['cantidad que trae']) ?? 0,
      unit: teamKey(o.unidad ?? '') || 'g',
    }))
    .filter((c) => c.name && c.price > 0 && c.qty > 0);
}

type ParamsPatch = Partial<Omit<CostParams, 'packaging'>> & { packaging?: Partial<CostParams['packaging']> };

/** Pestaña «Parámetros de costeo» del catálogo (`Logic.parseParamsCostos`), solo lo que usa el margen. */
export function parseCatalogParams(csv: string): ParamsPatch {
  const p: ParamsPatch = { packaging: {} };
  const env = p.packaging as Partial<CostParams['packaging']>;
  for (const o of csvTable(csv, 'Parámetro')) {
    const k = teamKey(o.parametro ?? '');
    const n = costNumMx(o.valor ?? '');
    if (n === null) continue;
    if (k.startsWith('iva')) p.iva = n;
    else if (k.startsWith('costo fijo')) p.fixed = n;
    else if (k.startsWith('envase') && k.indexOf('caliente') > 0) env.llevar_caliente = n;
    else if (k.startsWith('envase') && k.indexOf('frio') > 0) env.llevar_frio = n;
    else if (k.startsWith('envase') && k.indexOf('barra') > 0) env.barra = n;
  }
  return p;
}

/** Ajustes guardados por la app (`over`: `fijo`, `iva`, `envases`) como parche de `CostParams`. */
export function appParams(over: Record<string, unknown> | null | undefined): ParamsPatch {
  if (!over) return {};
  const p: ParamsPatch = {};
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : costNum(v));
  const iva = n(over.iva);
  const fixed = n(over.fijo);
  if (iva !== null) p.iva = iva;
  if (fixed !== null) p.fixed = fixed;
  const env = over.envases;
  if (env && typeof env === 'object') {
    p.packaging = {};
    for (const k of ['llevar_caliente', 'llevar_frio', 'barra'] as const) {
      const v = n((env as Record<string, unknown>)[k]);
      if (v !== null) p.packaging[k] = v;
    }
  }
  return p;
}

/** Predeterminado, luego el catálogo, luego lo de la app (como `Cost.d()`). */
export function mergeCostParams(...patches: ParamsPatch[]): CostParams {
  const out: CostParams = { ...DEFAULT_COST_PARAMS, packaging: { ...DEFAULT_COST_PARAMS.packaging } };
  for (const p of patches) {
    if (p.iva !== undefined) out.iva = p.iva;
    if (p.fixed !== undefined) out.fixed = p.fixed;
    Object.assign(out.packaging, p.packaging ?? {});
  }
  return out;
}

// ---------- Unidades

function unitKind(u: string): 'm' | 'v' | 'p' | '' {
  const f = teamKey(u);
  if (/^(g|gr|gramo|gramos|kg|kilogramo|kilogramos)$/.test(f)) return 'm';
  if (/^(ml|mililitro|mililitros|l|litro|litros|cl)$/.test(f)) return 'v';
  if (/^(pza|pza\.|pieza|piezas|unidad|unidades|u)$/.test(f)) return 'p';
  return '';
}

const FACTOR: Record<string, number> = {
  kg: 1000,
  kilogramo: 1000,
  kilogramos: 1000,
  l: 1000,
  litro: 1000,
  litros: 1000,
  cl: 10,
};
const unitFactor = (u: string) => FACTOR[teamKey(u)] ?? 1;

/** `Logic.convierte`: g ↔ ml se toman 1 a 1 (y se marca como supuesto); piezas solo con piezas. */
export function convertQty(qty: number | null, from: string, to: string): number | null {
  const a = unitKind(from);
  const b = unitKind(to);
  if (qty === null || !a || !b) return null;
  if ((a === 'p' || b === 'p') && a !== b) return null;
  return (qty * unitFactor(from)) / unitFactor(to);
}

// ---------- Recetas

/** Una receta como la guarda la app (`team_recipes.data_json`); solo lo que usa el costeo. */
export interface CostRecipe {
  nombre: string;
  cat?: string;
  filas?: { n?: string; c?: unknown; u?: string; p?: unknown; pc?: unknown; pu?: string }[];
  rinde?: { c?: unknown; u?: string };
  serv?: string;
  temp?: string;
  soloBarra?: boolean;
}

interface Line {
  ing: string;
  qty: number | null;
  unit: string;
  /** Precio escrito en la fila de la calculadora (ingrediente nuevo). */
  own: CostItem | null;
}

function recipeLines(r: CostRecipe): Line[] {
  return (r.filas ?? [])
    .filter((f) => f.n?.trim())
    .map((f) => {
      const price = costNum(f.p);
      const qty = costNum(f.pc);
      return {
        ing: String(f.n).trim(),
        qty: costNum(f.c),
        unit: f.u ?? '',
        own: price && price > 0 && qty && qty > 0 && f.pu ? { name: '', price, qty, unit: f.pu } : null,
      };
    });
}

type CostIndex = Map<string, CostItem>;

/** `Logic.unirCostos`: gana el primero que trae el ingrediente. */
function indexCosts(...lists: CostItem[][]): CostIndex {
  const m: CostIndex = new Map();
  for (const list of lists)
    for (const c of list) {
      const k = teamKey(c.name);
      if (!m.has(k)) m.set(k, c);
    }
  return m;
}

function lineCost(l: Line, costs: CostIndex): { pesos: number } | { missing: 'sin costo' | 'unidad' } {
  let c: CostItem | null = costs.get(teamKey(l.ing)) ?? null;
  if (!c || !(c.price > 0) || !(c.qty > 0)) c = l.own;
  if (!c && /^(agua|hielo)$/.test(teamKey(l.ing))) return { pesos: 0 };
  if (!c) return { missing: 'sin costo' };
  const q = convertQty(l.qty, l.unit, c.unit);
  if (q === null) return { missing: 'unidad' };
  return { pesos: (q * c.price) / c.qty };
}

function linesCost(lines: Line[], costs: CostIndex): { pesos: number; missing: string[] } {
  let pesos = 0;
  const missing: string[] = [];
  for (const l of lines) {
    const r = lineCost(l, costs);
    if ('pesos' in r) pesos += r.pesos;
    else missing.push(r.missing === 'unidad' ? `${l.ing} (unidad distinta)` : l.ing);
  }
  return { pesos, missing };
}

export const isPrep = (r: CostRecipe) => r.cat === 'Preparado';

/** `Logic.costoPreparados`: cada preparado se vuelve un ingrediente (costo de la tanda por lo que rinde). */
function prepCosts(
  recipes: CostRecipe[],
  base: CostIndex,
): { items: CostItem[]; missing: Map<string, string[]> } {
  const preps = new Map<string, CostRecipe>();
  for (const r of recipes) if (isPrep(r) && (costNum(r.rinde?.c) ?? 0) > 0) preps.set(teamKey(r.nombre), r);
  const done = new Map<string, { item: CostItem; missing: string[] }>();
  const busy = new Set<string>();
  const calc = (key: string): { item: CostItem; missing: string[] } | null => {
    const hit = done.get(key);
    if (hit) return hit;
    if (busy.has(key)) return null;
    busy.add(key);
    const r = preps.get(key) as CostRecipe;
    const lines = recipeLines(r).filter((l) => teamKey(l.ing) !== key);
    const deps: CostItem[] = [];
    const incomplete: string[] = [];
    for (const l of lines) {
      const k = teamKey(l.ing);
      if (!preps.has(k)) continue;
      const d = calc(k);
      if (!d) continue;
      deps.push(d.item);
      if (d.missing.length) incomplete.push(`${d.item.name} (incompleto)`);
    }
    const cs = linesCost(lines, indexCosts(deps, [...base.values()]));
    const out = {
      item: {
        name: r.nombre,
        price: cs.pesos,
        qty: costNum(r.rinde?.c) ?? 0,
        unit: teamKey(r.rinde?.u ?? '') || 'g',
      },
      missing: [
        ...cs.missing,
        ...incomplete.filter((n) => !cs.missing.includes(n.replace(/ \(incompleto\)$/, ''))),
      ],
    };
    busy.delete(key);
    done.set(key, out);
    return out;
  };
  for (const k of preps.keys()) calc(k);
  return {
    items: [...done.values()].map((d) => d.item),
    missing: new Map([...done.values()].map((d) => [teamKey(d.item.name), d.missing])),
  };
}

/** `envaseDe`: el envase para llevar más caro según la temperatura; solo barra si así se vende. */
export function packagingFor(r: CostRecipe, p: CostParams): number {
  const temp = r.temp || (r.serv === 'llevar_frio' ? 'fria' : 'caliente');
  const onlyBar = r.soloBarra !== undefined ? !!r.soloBarra : r.serv === 'barra';
  if (onlyBar) return p.packaging.barra;
  if (temp === 'fria') return p.packaging.llevar_frio;
  if (temp === 'ambas') return Math.max(p.packaging.llevar_frio, p.packaging.llevar_caliente);
  return p.packaging.llevar_caliente;
}

export interface RecipeCost {
  key: string;
  name: string;
  /** Costo por pieza: insumos + envase + costo fijo, en centavos. */
  cents: number;
  /** Solo los insumos (para una opción del POS que suma esta receta, como un shot extra). */
  ingredientsCents: number;
  /** Ingredientes sin precio o con unidad que no se puede convertir: el costo sale incompleto. */
  missing: string[];
}

/**
 * Costo de cada receta que se vende (no los preparados), con los precios de la app primero y luego los del
 * catálogo, como la Calculadora.
 */
export function recipeCosts(input: {
  appCosts: CostItem[];
  catalogCosts: CostItem[];
  recipes: CostRecipe[];
  params: CostParams;
}): RecipeCost[] {
  const priced = input.appCosts.filter((c) => c.price > 0 && c.qty > 0);
  const base = indexCosts(priced, input.catalogCosts);
  const preps = prepCosts(input.recipes, base);
  const all = indexCosts(preps.items, [...base.values()]);
  return input.recipes
    .filter((r) => !isPrep(r) && r.nombre?.trim())
    .map((r) => {
      const lines = recipeLines(r);
      const cs = linesCost(lines, all);
      const incomplete = lines
        .filter((l) => preps.missing.get(teamKey(l.ing))?.length && !cs.missing.includes(l.ing))
        .map((l) => `${l.ing} (incompleto)`);
      const extra = packagingFor(r, input.params) + input.params.fixed;
      return {
        key: teamKey(r.nombre),
        name: r.nombre.trim(),
        cents: Math.round((cs.pesos + extra) * 100),
        ingredientsCents: Math.round(cs.pesos * 100),
        missing: [...cs.missing, ...incomplete],
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

// ---------- Margen de lo vendido

/** Cómo quedó ligado un producto u opción del POS: `''` en `recipeKey` = «no lleva receta». */
export interface PosLink {
  itemId: string;
  kind: 'item' | 'mod';
  recipeKey: string;
}

export type MenuClass = 'star' | 'plowhorse' | 'puzzle' | 'dog';

export interface SoldItem {
  itemId: string;
  name: string;
  qty: number;
  /** Venta con IVA; null si alguna línea no trajo importe. */
  cents: number | null;
}

export interface SoldMod {
  /** Producto al que se le pidió. */
  parentId: string;
  itemId: string;
  name: string;
  qty: number;
}

export interface MarginRow {
  itemId: string;
  name: string;
  qty: number;
  salesCents: number | null;
  /** Venta sin IVA. */
  netCents: number | null;
  /** Costo por pieza de la receta (sin opciones). */
  unitCostCents: number | null;
  /** Costo de lo vendido: receta × piezas + opciones ligadas. */
  costCents: number | null;
  marginCents: number | null;
  /** Margen sobre la venta sin IVA, en % con un decimal. */
  marginPct: number | null;
  recipe: { key: string; name: string; manual: boolean } | null;
  /** «No lleva receta» (merch, bolsa de grano…): fuera del margen. */
  skip: boolean;
  missing: string[];
  class: MenuClass | null;
}

export interface MarginModRow {
  itemId: string;
  name: string;
  qty: number;
  recipe: { key: string; name: string; manual: boolean } | null;
  skip: boolean;
  /** Costo de insumos por vez que se pide. */
  unitCostCents: number | null;
}

export interface MarginReport {
  iva: number;
  rows: MarginRow[];
  mods: MarginModRow[];
  totals: {
    /** Venta sin IVA de los productos con costo. */
    netCents: number;
    costCents: number;
    marginCents: number;
    marginPct: number | null;
    /** Qué parte de la venta (con IVA) tiene costo, en %. */
    coveredPct: number | null;
  };
  /** Promedios que separan la matriz: piezas mínimas para «popular» y margen por pieza. */
  matrix: { minQty: number; avgMarginCents: number } | null;
}

const pct1 = (num: number, den: number) => (den ? Math.round((num / den) * 1000) / 10 : null);

/**
 * Margen por producto y matriz de ingeniería de menú (Kasavana y Smith): popular si vende al menos el 70 % del
 * promedio de piezas por producto; rentable si su margen por pieza es mayor o igual al promedio ponderado.
 */
export function marginReport(input: {
  items: SoldItem[];
  mods: SoldMod[];
  recipes: RecipeCost[];
  links: PosLink[];
  iva: number;
}): MarginReport {
  const byKey = new Map(input.recipes.map((r) => [r.key, r]));
  const manual = new Map(input.links.map((l) => [`${l.kind}:${l.itemId}`, l.recipeKey]));
  const resolve = (kind: 'item' | 'mod', itemId: string, name: string) => {
    const m = manual.get(`${kind}:${itemId}`);
    if (m === '') return { recipe: null, skip: true };
    const r = m !== undefined ? byKey.get(m) : byKey.get(teamKey(name));
    return { recipe: r ? { r, manual: m !== undefined } : null, skip: false };
  };

  const modAgg = new Map<string, { name: string; qty: number }>();
  for (const m of input.mods) {
    const a = modAgg.get(m.itemId) ?? { name: m.name, qty: 0 };
    a.qty += m.qty;
    modAgg.set(m.itemId, a);
  }
  const mods: MarginModRow[] = [...modAgg.entries()]
    .map(([itemId, a]) => {
      const res = resolve('mod', itemId, a.name);
      return {
        itemId,
        name: a.name,
        qty: a.qty,
        recipe: res.recipe
          ? { key: res.recipe.r.key, name: res.recipe.r.name, manual: res.recipe.manual }
          : null,
        skip: res.skip,
        unitCostCents: res.recipe ? res.recipe.r.ingredientsCents : null,
      };
    })
    .sort((a, b) => b.qty - a.qty);
  const modCost = new Map(mods.map((m) => [m.itemId, m.unitCostCents ?? 0]));
  const modsByParent = new Map<string, number>();
  for (const m of input.mods)
    modsByParent.set(m.parentId, (modsByParent.get(m.parentId) ?? 0) + m.qty * (modCost.get(m.itemId) ?? 0));

  const div = 1 + input.iva / 100;
  const rows: MarginRow[] = input.items.map((it) => {
    const res = resolve('item', it.itemId, it.name);
    const r = res.recipe?.r ?? null;
    const net = it.cents === null ? null : Math.round(it.cents / div);
    const cost = r ? r.cents * it.qty + Math.round(modsByParent.get(it.itemId) ?? 0) : null;
    const margin = net !== null && cost !== null ? net - cost : null;
    return {
      itemId: it.itemId,
      name: it.name,
      qty: it.qty,
      salesCents: it.cents,
      netCents: net,
      unitCostCents: r ? r.cents : null,
      costCents: cost,
      marginCents: margin,
      marginPct: margin !== null && net ? pct1(margin, net) : null,
      recipe: r && res.recipe ? { key: r.key, name: r.name, manual: res.recipe.manual } : null,
      skip: res.skip,
      missing: r ? r.missing : [],
      class: null,
    };
  });

  const costed = rows.filter((r) => r.marginCents !== null && r.qty > 0);
  let matrix: MarginReport['matrix'] = null;
  if (costed.length) {
    const qty = costed.reduce((s, r) => s + r.qty, 0);
    const minQty = (0.7 * qty) / costed.length;
    const avgMarginCents = costed.reduce((s, r) => s + (r.marginCents ?? 0), 0) / qty;
    for (const r of costed) {
      const popular = r.qty >= minQty;
      const rich = (r.marginCents ?? 0) / r.qty >= avgMarginCents;
      r.class = popular ? (rich ? 'star' : 'plowhorse') : rich ? 'puzzle' : 'dog';
    }
    matrix = { minQty: Math.round(minQty * 10) / 10, avgMarginCents: Math.round(avgMarginCents) };
  }

  const netCents = costed.reduce((s, r) => s + (r.netCents ?? 0), 0);
  const costCents = costed.reduce((s, r) => s + (r.costCents ?? 0), 0);
  const allSales = rows.reduce((s, r) => s + (r.salesCents ?? 0), 0);
  const coveredSales = costed.reduce((s, r) => s + (r.salesCents ?? 0), 0);
  rows.sort((a, b) => (b.salesCents ?? 0) - (a.salesCents ?? 0) || b.qty - a.qty);
  return {
    iva: input.iva,
    rows,
    mods,
    totals: {
      netCents,
      costCents,
      marginCents: netCents - costCents,
      marginPct: pct1(netCents - costCents, netCents),
      coveredPct: pct1(coveredSales, allSales),
    },
    matrix,
  };
}
