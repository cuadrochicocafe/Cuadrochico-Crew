/**
 * Números, etapa 2: margen de lo vendido. Junta las ventas del POS (ya resumidas en `pos_sales.lines_json`) con
 * el costo de las recetas de la app del equipo (precios de la app y del catálogo, ajustes de costeo) y las ligas
 * producto ↔ receta que se hacen a mano en el admin.
 */
import {
  appParams,
  type CostItem,
  type CostRecipe,
  type MarginDashboard,
  type MarginLinkRequest,
  marginReport,
  mergeCostParams,
  parseCatalogCosts,
  parseCatalogParams,
  type RecipeCost,
  recipeCosts,
} from '@cuadrochico/core';
import type { Env } from './env';
import { salesPeriod } from './posSales';

/** Costo actual de cada receta que se vende, como la Calculadora de la app del equipo. */
export async function currentRecipeCosts(db: D1Database): Promise<{ recipes: RecipeCost[]; iva: number }> {
  const [ing, rec, params, tabs] = await db.batch<Record<string, unknown>>([
    db.prepare('SELECT name, price_cents, qty, unit FROM team_ingredients WHERE deleted = 0'),
    db.prepare('SELECT data_json FROM team_recipes WHERE deleted = 0'),
    db.prepare("SELECT value_json FROM team_settings WHERE key = 'params'"),
    db.prepare('SELECT csv FROM team_catalog_tabs WHERE csv IS NOT NULL'),
  ]);
  const appCosts: CostItem[] = (ing?.results ?? []).map((r) => ({
    name: String(r.name),
    price: Number(r.price_cents) / 100,
    qty: Number(r.qty),
    unit: String(r.unit),
  }));
  const recipes: CostRecipe[] = [];
  for (const r of rec?.results ?? []) {
    try {
      const data = JSON.parse(String(r.data_json)) as CostRecipe;
      if (data && typeof data.nombre === 'string') recipes.push(data);
    } catch {
      // Una receta mal guardada no tumba el tablero.
    }
  }
  // Las pestañas del catálogo se reconocen por su encabezado («Ingrediente…», «Parámetro…»).
  const csvs = (tabs?.results ?? []).map((r) => String(r.csv));
  const catalogCosts = csvs.flatMap((csv) => parseCatalogCosts(csv));
  const catalogParams =
    csvs.map((csv) => parseCatalogParams(csv)).find((p) => Object.keys(p).length > 1) ?? {};
  let over: Record<string, unknown> | null = null;
  const pj = params?.results[0]?.value_json;
  if (typeof pj === 'string')
    try {
      over = JSON.parse(pj) as Record<string, unknown>;
    } catch {
      over = null;
    }
  const p = mergeCostParams(catalogParams, appParams(over));
  return { recipes: recipeCosts({ appCosts, catalogCosts, recipes, params: p }), iva: p.iva };
}

const num = (x: unknown) => (typeof x === 'number' ? x : 0);

/** Margen de las ventas completadas de los últimos `days` días locales. */
export async function marginDashboard(env: Env, days: number, now = new Date()): Promise<MarginDashboard> {
  const { from, today, start, end } = salesPeriod(env, days, now);
  const db = env.DB;
  const WHERE = "s.status = 'completed' AND s.created_at >= ?1 AND s.created_at < ?2";
  const [items, mods, links, namesRow] = await db.batch<Record<string, unknown>>([
    db
      .prepare(`SELECT json_extract(l.value, '$.i') AS i, MAX(json_extract(l.value, '$.n')) AS n,
      SUM(json_extract(l.value, '$.q')) AS q, SUM(json_extract(l.value, '$.c')) AS c,
      COUNT(json_extract(l.value, '$.c')) AS priced, COUNT(*) AS rows
      FROM pos_sales s, json_each(s.lines_json) l WHERE ${WHERE} GROUP BY i`)
      .bind(start, end),
    // La cantidad de una opción es por pieza: se multiplica por las piezas de la línea.
    db
      .prepare(`SELECT json_extract(l.value, '$.i') AS p, json_extract(m.value, '$.i') AS i,
      MAX(json_extract(m.value, '$.n')) AS n,
      SUM(COALESCE(json_extract(m.value, '$.q'), 1) * COALESCE(json_extract(l.value, '$.q'), 1)) AS q
      FROM pos_sales s, json_each(s.lines_json) l, json_each(l.value, '$.m') m WHERE ${WHERE} GROUP BY p, i`)
      .bind(start, end),
    db.prepare('SELECT item_id, kind, recipe_key FROM pos_recipe_links'),
    db.prepare('SELECT names_json FROM pos_menu WHERE id = 1'),
  ]);
  let names: Record<string, string> = {};
  try {
    names = JSON.parse(String(namesRow?.results[0]?.names_json ?? '{}')) as Record<string, string>;
  } catch {
    names = {};
  }
  const label = (id: unknown, name: unknown) => String(name || names[String(id)] || 'Producto sin nombre');
  const { recipes, iva } = await currentRecipeCosts(db);
  const report = marginReport({
    items: (items?.results ?? [])
      .filter((r) => r.i)
      .map((r) => ({
        itemId: String(r.i),
        name: label(r.i, r.n),
        qty: num(r.q),
        cents: num(r.priced) === num(r.rows) ? num(r.c) : null,
      })),
    mods: (mods?.results ?? [])
      .filter((r) => r.i && r.p)
      .map((r) => ({ parentId: String(r.p), itemId: String(r.i), name: label(r.i, r.n), qty: num(r.q) })),
    recipes,
    links: (links?.results ?? []).map((r) => ({
      itemId: String(r.item_id),
      kind: r.kind === 'mod' ? 'mod' : 'item',
      recipeKey: String(r.recipe_key),
    })),
    iva,
  });
  return { ...report, from, to: today, days, recipes };
}

/** Guarda (o quita, con `recipeKey: null`) la liga de un producto u opción del POS. */
export async function saveMarginLink(db: D1Database, link: MarginLinkRequest, by: string, now = new Date()) {
  if (link.recipeKey === null) {
    await db
      .prepare('DELETE FROM pos_recipe_links WHERE item_id = ? AND kind = ?')
      .bind(link.itemId, link.kind)
      .run();
    return;
  }
  await db
    .prepare(
      `INSERT INTO pos_recipe_links (item_id, kind, recipe_key, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (item_id, kind) DO UPDATE SET recipe_key = excluded.recipe_key,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    )
    .bind(link.itemId, link.kind, link.recipeKey, by, now.toISOString())
    .run();
}
