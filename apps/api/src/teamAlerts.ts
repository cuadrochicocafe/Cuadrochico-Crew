import {
  type AlertEntry,
  type InboxEntryInput,
  localDate,
  parseTeamCatalog,
  type TeamCatalogData,
  teamEntryAlert,
  teamEveningReminder,
  teamMorningDigest,
} from '@cuadrochico/core';
import { readCatalog } from './catalog';
import { type Env, settingsFor } from './env';
import { readStock } from './inbox';
import { notifyTeam } from './telegram';

/*
 * Avisos de la app del equipo al chat de gerentes: al momento (lo que manda la app), en el resumen de la
 * mañana y en el recordatorio de la tarde. Los textos se arman en core (teamAlerts.ts).
 */

/** Cron del recordatorio de la tarde (17:31 en Monterrey = 23:31 UTC). */
export const TEAM_REMINDER_CRON = '31 23 * * *';

/** Hasta cuántos días atrás se leen entradas para los resúmenes (conteos, cierres y horario). */
const DIGEST_DAYS = 45;

/** Catálogo del equipo con la última versión buena de cada pestaña; `null` si nunca se leyó el de insumos. */
export async function loadTeamCatalog(db: D1Database, today: string): Promise<TeamCatalogData | null> {
  const { tabs } = await readCatalog(db);
  const csv: Record<string, string | null> = {};
  for (const t of Object.values(tabs)) csv[t.key] = t.csv;
  if (!csv.insumos) return null;
  return parseTeamCatalog(csv, today);
}

interface EntryRow {
  id: string;
  tipo: string;
  data_json: string;
}

const toAlertEntry = (r: EntryRow): AlertEntry => ({
  id: r.id,
  tipo: r.tipo,
  datos: JSON.parse(r.data_json) as Record<string, unknown>,
});

async function recentEntries(db: D1Database, now: Date): Promise<AlertEntry[]> {
  const since = new Date(now.getTime() - DIGEST_DAYS * 86_400_000).toISOString();
  const { results } = await db
    .prepare(
      `SELECT id, tipo, data_json FROM team_entries
       WHERE tipo IN ('conteo', 'cierre', 'horario') AND received_at >= ? ORDER BY seq LIMIT 5000`,
    )
    .bind(since)
    .all<EntryRow>();
  return results.map(toAlertEntry);
}

/** Avisa al chat de gerentes lo que acaba de llegar desde la app (lo importado del Form no se avisa). */
export async function notifyTeamEntries(env: Env, fresh: InboxEntryInput[], actor: string): Promise<void> {
  try {
    const today = localDate(new Date(), settingsFor(env).timezone);
    const catalog = fresh.some((e) => e.tipo === 'conteo') ? await loadTeamCatalog(env.DB, today) : null;
    const byId = new Map(fresh.map((e) => [e.id, e]));
    const refs = new Map<string, AlertEntry>();
    const wanted = fresh.flatMap((e) =>
      e.tipo === 'horario' && typeof e.datos.ref === 'string' && !byId.has(e.datos.ref) ? [e.datos.ref] : [],
    );
    if (wanted.length) {
      const { results } = await env.DB.prepare(
        `SELECT id, tipo, data_json FROM team_entries WHERE id IN (${wanted.map(() => '?').join(',')})`,
      )
        .bind(...wanted)
        .all<EntryRow>();
      for (const r of results) refs.set(r.id, toAlertEntry(r));
    }
    const findEntry = (id: string) => byId.get(id) ?? refs.get(id);
    for (const e of fresh) {
      const text = teamEntryAlert(e, actor, { catalog, findEntry });
      if (text) await notifyTeam(env, text);
    }
  } catch (err) {
    console.error('avisos del equipo', err);
  }
}

/** Sección del equipo para el resumen de la mañana; `null` si no hay catálogo o nada que contar. */
export async function teamDigestText(env: Env, now: Date): Promise<string | null> {
  const settings = settingsFor(env);
  const catalog = await loadTeamCatalog(env.DB, localDate(now, settings.timezone));
  if (!catalog) return null;
  const [stock, entries] = await Promise.all([readStock(env.DB), recentEntries(env.DB, now)]);
  return teamMorningDigest({ now, settings, catalog, stock, entries });
}

/** Recordatorio de la tarde. Regresa el texto enviado, o null si no faltaba nada. */
export async function sendTeamReminder(env: Env, now = new Date()): Promise<string | null> {
  if (!(await loadTeamCatalog(env.DB, localDate(now, settingsFor(env).timezone)))) return null;
  const text = teamEveningReminder({
    now,
    settings: settingsFor(env),
    entries: await recentEntries(env.DB, now),
  });
  if (text) await notifyTeam(env, text);
  return text;
}
