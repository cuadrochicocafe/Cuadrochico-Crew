/**
 * Menú digital (etapa 1: solo ver). Cada lectura del menú del POS (cron de 15 min y webhooks del catálogo)
 * guarda el menú ya armado; al servirlo se apagan los productos y opciones pausados según la última revisión de
 * pausas (que el webhook de pausas actualiza en segundos). Las reglas viven en core/publicMenu.ts.
 */
import {
  describeMenuShape,
  type OrderCatalog,
  type PauseSnapshot,
  type PublicMenu,
  pausedIds,
  polotabMap,
  posMenuNames,
  readPosMenu,
  withAvailability,
} from '@cuadrochico/core';
import type { Env } from './env';
import { polotabEnabled, polotabRequest, syncPolotabPrices } from './polotab';
import { syncPolotabPauses } from './polotabPauses';

export async function savePublicMenu(
  db: D1Database,
  raw: unknown,
  channelId: string,
  now: Date,
): Promise<boolean> {
  const read = readPosMenu(raw, channelId, now);
  if (!read) return false;
  await db
    .prepare(
      `INSERT INTO pos_menu (id, menu_json, saved_at, names_json, catalog_json) VALUES (1, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET menu_json = excluded.menu_json, saved_at = excluded.saved_at,
         names_json = excluded.names_json, catalog_json = excluded.catalog_json`,
    )
    .bind(
      JSON.stringify(read.menu),
      now.toISOString(),
      JSON.stringify(posMenuNames(raw).names),
      JSON.stringify(read.catalog),
    )
    .run();
  return true;
}

/** Lo que pide el POS para cobrar cada producto (para los pedidos pick-up); null si aún no se guarda. */
export async function orderCatalogNow(db: D1Database): Promise<OrderCatalog | null> {
  const row = await db
    .prepare('SELECT catalog_json FROM pos_menu WHERE id = 1')
    .first<{ catalog_json: string | null }>();
  return row?.catalog_json ? (JSON.parse(row.catalog_json) as OrderCatalog) : null;
}

/** El menú con lo pausado apagado, o null si todavía no se ha leído de PoloTab. */
export async function publicMenuNow(db: D1Database, now: Date): Promise<PublicMenu | null> {
  const [menuRow, pauseRow] = await Promise.all([
    db.prepare('SELECT menu_json FROM pos_menu WHERE id = 1').first<{ menu_json: string }>(),
    db
      .prepare('SELECT snapshot_json FROM polotab_pauses WHERE id = 1')
      .first<{ snapshot_json: string | null }>(),
  ]);
  if (!menuRow) return null;
  const snapshot = pauseRow?.snapshot_json ? (JSON.parse(pauseRow.snapshot_json) as PauseSnapshot) : null;
  return withAvailability(JSON.parse(menuRow.menu_json) as PublicMenu, pausedIds(snapshot, now));
}

/** Para el admin: lee el menú de PoloTab ahora, lo guarda si se puede y dice qué encontró. */
export async function refreshPublicMenu(
  env: Env,
  now = new Date(),
): Promise<{ ok: boolean; detail: string }> {
  if (!polotabEnabled(env))
    return { ok: false, detail: 'PoloTab no está configurado (falta POLOTAB_API_KEY).' };
  const channelId = polotabMap.channelId;
  const raw = await polotabRequest(env, `menus/v1/channels/${channelId}/menus`, {}, now.getTime());
  const saved = await savePublicMenu(env.DB, raw, channelId, now);
  const shape = describeMenuShape(raw, channelId);
  return saved
    ? { ok: true, detail: `Listo: el menú digital quedó actualizado. Ábrelo en /menu.\n\n${shape}` }
    : {
        ok: false,
        detail: `No pude armar el menú digital con lo que mandó PoloTab. Copia esto y mándalo:\n\n${shape}`,
      };
}

/** Lo agotado tiene que verse pronto: al abrir /menu se revisan las pausas si la última revisión es más vieja. */
export const LIVE_PAUSES_MS = 30_000;
/**
 * Productos nuevos, precios y productos u opciones desactivados (no salen en pausas): el menú completo pesa más,
 * se relee si tiene más de un minuto.
 */
export const LIVE_MENU_MS = 60_000;

/** Aparta la revisión (una sola a la vez aunque lleguen muchos clientes juntos). */
async function claimPauses(db: D1Database, now: Date): Promise<boolean> {
  const res = await db
    .prepare(
      `INSERT INTO polotab_pauses (id, checked_at) VALUES (1, ?1)
       ON CONFLICT (id) DO UPDATE SET checked_at = ?1 WHERE checked_at IS NULL OR checked_at < ?2`,
    )
    .bind(now.toISOString(), new Date(now.getTime() - LIVE_PAUSES_MS).toISOString())
    .run();
  return res.meta.changes > 0;
}

async function claimMenu(db: D1Database, now: Date): Promise<boolean> {
  const res = await db
    .prepare('UPDATE pos_menu SET checked_at = ?1 WHERE id = 1 AND (checked_at IS NULL OR checked_at < ?2)')
    .bind(now.toISOString(), new Date(now.getTime() - LIVE_MENU_MS).toISOString())
    .run();
  return res.meta.changes > 0;
}

/**
 * Antes de servir /menu y de cobrar un pick-up: si las pausas tienen más de 30 s y el menú más de 1 min, se vuelven
 * a leer de PoloTab ahí mismo (el cliente ve lo agotado y lo desactivado ya); si no hay menú, se lee en segundo plano. Si PoloTab falla, se
 * sirve lo último guardado. No depende de que lleguen los webhooks.
 */
export async function refreshLiveMenu(
  env: Env,
  now: Date,
  inBackground: (p: Promise<unknown>) => void,
): Promise<void> {
  if (!polotabEnabled(env)) return;
  const hasMenu = await env.DB.prepare('SELECT 1 AS x FROM pos_menu WHERE id = 1').first();
  if (!hasMenu) inBackground(syncPolotabPrices(env, now, { minIntervalMs: 60_000 }));
  else if (await claimMenu(env.DB, now)) {
    // Ahí mismo (no en segundo plano): lo que se desactivó en el POS ya no sale en esta misma carga.
    try {
      await syncPolotabPrices(env, now);
    } catch (err) {
      console.error('menú en vivo', err);
    }
  }
  if (await claimPauses(env.DB, now)) {
    try {
      await syncPolotabPauses(env, now);
    } catch (err) {
      console.error('pausas en vivo', err);
    }
  }
}
