/**
 * Menú digital (etapa 1: solo ver). Cada lectura del menú del POS (cron de 15 min y webhooks del catálogo)
 * guarda el menú ya armado; al servirlo se apagan los productos y opciones pausados según la última revisión de
 * pausas (que el webhook de pausas actualiza en segundos). Las reglas viven en core/publicMenu.ts.
 */
import {
  buildPublicMenu,
  describeMenuShape,
  type PauseSnapshot,
  type PublicMenu,
  pausedIds,
  polotabMap,
  withAvailability,
} from '@cuadrochico/core';
import type { Env } from './env';
import { polotabEnabled, polotabRequest } from './polotab';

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
