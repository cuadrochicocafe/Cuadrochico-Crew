/**
 * Pausas del POS: cuando el equipo pausa algo en PoloTab porque se acabó (leche de almendra, un jarabe, el
 * cold brew…), avisa al chat de gerentes, agrupado. Se revisa cada 15 minutos y, si PoloTab manda el webhook
 * de pausas, a los pocos segundos. Las reglas y los textos viven en core/polotabPauses.ts.
 */
import {
  buildPauseSnapshot,
  type PauseSnapshot,
  parsePosPauses,
  pauseChangeMessage,
  pausedDigest,
  polotabMap,
  posMenuNames,
} from '@cuadrochico/core';
import { type Env, settingsFor } from './env';
import { polotabEnabled, polotabRequest } from './polotab';
import { notifyTeam } from './telegram';

/** Al pausar varias cosas seguidas llegan varios webhooks: se espera a que dejen de llegar para avisar una vez. */
export const PAUSE_QUIET_MS = 20_000;

interface PauseRow {
  snapshot_json: string | null;
  saved_at: string | null;
  dirty_at: string | null;
}

const readRow = (db: D1Database) =>
  db.prepare('SELECT snapshot_json, saved_at, dirty_at FROM polotab_pauses WHERE id = 1').first<PauseRow>();

const parseSnapshot = (json: string | null | undefined): PauseSnapshot | null =>
  json ? (JSON.parse(json) as PauseSnapshot) : null;

/**
 * Lee lo pausado en PoloTab, lo compara con la revisión anterior y avisa lo que cambió. La primera vez solo
 * guarda (no avisa todo lo que ya estaba pausado). Regresa el aviso enviado o null.
 */
export async function syncPolotabPauses(env: Env, now = new Date()): Promise<string | null> {
  if (!polotabEnabled(env)) return null;
  const feed = await polotabRequest(env, 'menus/v1/unavailable_entities', {}, now.getTime());
  const paused = parsePosPauses(feed, now);
  const row = await readRow(env.DB);
  const prev = parseSnapshot(row?.snapshot_json);
  const key = (ids: { id: string }[]) =>
    ids
      .map((x) => x.id)
      .sort()
      .join(',');
  // Lo normal es que nada cambie: entonces ni se pide el menú ni se guarda.
  if (prev && key(prev.entities) === key(paused)) return null;
  // El menú (nombres) solo hace falta si hay algo pausado; para quitar pausas basta lo guardado.
  const menu = paused.length
    ? posMenuNames(
        await polotabRequest(env, `menus/v1/channels/${polotabMap.channelId}/menus`, {}, now.getTime()),
      )
    : { names: {}, products: [] };
  const curr = buildPauseSnapshot(paused, menu, prev, now);
  const json = JSON.stringify(curr);
  // Si otra revisión guardó mientras tanto, esa ya avisó: esta no hace nada (evita avisos dobles).
  const res = row
    ? await env.DB.prepare(
        'UPDATE polotab_pauses SET snapshot_json = ?, saved_at = ? WHERE id = 1 AND saved_at IS ?',
      )
        .bind(json, now.toISOString(), row.saved_at)
        .run()
    : await env.DB.prepare(
        'INSERT OR IGNORE INTO polotab_pauses (id, snapshot_json, saved_at) VALUES (1, ?, ?)',
      )
        .bind(json, now.toISOString())
        .run();
  if (!res.meta.changes || !prev) return null;
  const text = pauseChangeMessage(prev, curr, now, settingsFor(env).timezone);
  if (text) await notifyTeam(env, text);
  return text;
}

/** Webhook `unavailable_entity.*`: espera a que dejen de llegar y revisa una sola vez. */
export async function onPolotabPauseEvent(env: Env, quietMs = PAUSE_QUIET_MS): Promise<string | null> {
  // Única aunque lleguen dos en el mismo milisegundo.
  const mark = `${new Date().toISOString()} ${crypto.randomUUID()}`;
  await env.DB.prepare(
    `INSERT INTO polotab_pauses (id, dirty_at) VALUES (1, ?)
     ON CONFLICT (id) DO UPDATE SET dirty_at = excluded.dirty_at`,
  )
    .bind(mark)
    .run();
  if (quietMs > 0) await new Promise((r) => setTimeout(r, quietMs));
  if ((await readRow(env.DB))?.dirty_at !== mark) return null;
  return syncPolotabPauses(env);
}

/** Lo que sigue pausado, para el resumen de la mañana (con la última revisión guardada). */
export async function pausedDigestText(env: Env, now: Date): Promise<string | null> {
  if (!polotabEnabled(env)) return null;
  return pausedDigest(parseSnapshot((await readRow(env.DB))?.snapshot_json), now, settingsFor(env).timezone);
}
