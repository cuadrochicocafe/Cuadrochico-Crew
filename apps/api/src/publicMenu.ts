/**
 * Menú digital (etapa 1: solo ver). Cada lectura del menú del POS (cron de 15 min y webhooks del catálogo)
 * guarda el menú ya armado; al servirlo se apagan los productos y opciones pausados según la última revisión de
 * pausas (que el webhook de pausas actualiza en segundos). Las reglas viven en core/publicMenu.ts.
 */
import {
  buildPublicMenu,
  type PauseSnapshot,
  type PublicMenu,
  pausedIds,
  withAvailability,
} from '@cuadrochico/core';

export async function savePublicMenu(
  db: D1Database,
  raw: unknown,
  channelId: string,
  now: Date,
): Promise<boolean> {
  const menu = buildPublicMenu(raw, channelId, now);
  if (!menu) return false;
  await db
    .prepare(
      `INSERT INTO pos_menu (id, menu_json, saved_at) VALUES (1, ?, ?)
       ON CONFLICT (id) DO UPDATE SET menu_json = excluded.menu_json, saved_at = excluded.saved_at`,
    )
    .bind(JSON.stringify(menu), now.toISOString())
    .run();
  return true;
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
