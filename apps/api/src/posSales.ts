/**
 * Ventas del POS (PoloTab) guardadas para el tablero de números. Cada pedido se guarda completo:
 * - al llegar el webhook `orders.*` de cualquier pedido;
 * - en el cron: los pedidos nuevos desde el último guardado, y los que siguen abiertos se vuelven a pedir.
 */
import {
  addDays,
  describePosPayments,
  isFinalPosStatus,
  localDate,
  posSaleHead,
  posSaleLines,
  posSaleList,
  posSalePayMethod,
  type SalesDashboard,
} from '@cuadrochico/core';
import { type Env, settingsFor } from './env';
import { polotabEnabled, polotabRequest } from './polotab';

/** Las ventas de prueba que muestra el admin: hasta $10. */
const TEST_SALE_MAX_CENTS = 1000;
/** Pedidos abiertos que se vuelven a pedir por vuelta del cron (para no pasarnos de llamadas). */
const REFRESH_PER_RUN = 5;
/** Pedidos nuevos por vuelta: Cloudflare limita las llamadas por vuelta del cron (lo demás lo guarda el webhook). */
const NEW_PER_RUN = 10;

/** Lo que suma el tablero de una venta, en forma compacta (ver migración 0014). */
function compact(raw: unknown): { lines: string; pay: string } {
  const lines = posSaleLines(raw).map((l) => ({
    i: l.itemId,
    n: l.name,
    q: l.qty,
    c: l.cents,
    m: l.mods.map((m) => ({ i: m.itemId, n: m.name, q: m.qty })),
  }));
  return { lines: JSON.stringify(lines), pay: posSalePayMethod(raw) };
}

/** Ventas guardadas antes de la 1.13: se les sacan líneas y forma de pago (solo D1, sin llamar a PoloTab). */
export async function backfillPosSaleLines(db: D1Database, limit = 100): Promise<number> {
  const { results } = await db
    .prepare('SELECT id, data_json FROM pos_sales WHERE lines_json IS NULL LIMIT ?')
    .bind(limit)
    .all<{ id: string; data_json: string }>();
  if (!results.length) return 0;
  await db.batch(
    results.map((r) => {
      const { lines, pay } = compact(JSON.parse(r.data_json));
      return db
        .prepare('UPDATE pos_sales SET lines_json = ?, pay_method = ? WHERE id = ?')
        .bind(lines, pay, r.id);
    }),
  );
  return results.length;
}

/** Pide un pedido completo a PoloTab y lo guarda (o actualiza). */
export async function savePosSale(env: Env, id: string, now = new Date()): Promise<boolean> {
  if (!polotabEnabled(env)) return false;
  const raw = await polotabRequest(env, `orders/v1/orders/${id}`, {}, now.getTime());
  const head = posSaleHead(raw, now.toISOString());
  if (!head) return false;
  const { lines, pay } = compact(raw);
  await env.DB.prepare(
    `INSERT INTO pos_sales (id, created_at, status, total_cents, data_json, fetched_at, lines_json, pay_method)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET status = excluded.status, total_cents = excluded.total_cents,
       data_json = excluded.data_json, fetched_at = excluded.fetched_at, lines_json = excluded.lines_json,
       pay_method = excluded.pay_method`,
  )
    .bind(
      head.id,
      head.createdAt,
      head.status,
      head.totalCents,
      JSON.stringify(raw),
      now.toISOString(),
      lines,
      pay,
    )
    .run();
  return true;
}

/** Cron: guarda los pedidos nuevos y vuelve a pedir los abiertos de las últimas 48 h. Regresa cuántos guardó. */
export async function syncPosSales(env: Env, now = new Date()): Promise<number> {
  await backfillPosSaleLines(env.DB);
  if (!polotabEnabled(env)) return 0;
  const last = await env.DB.prepare('SELECT id FROM pos_sales ORDER BY created_at DESC LIMIT 1').first<{
    id: string;
  }>();
  const path = `orders/v1/orders?limit=${NEW_PER_RUN}${last ? `&created_after=${last.id}` : ''}`;
  const list = posSaleList(await polotabRequest(env, path, {}, now.getTime()), now.toISOString());
  const done = new Set<string>();
  if (list.length) {
    const { results } = await env.DB.prepare(
      `SELECT id, status FROM pos_sales WHERE id IN (${list.map(() => '?').join(',')})`,
    )
      .bind(...list.map((o) => o.id))
      .all<{ id: string; status: string }>();
    for (const r of results) if (isFinalPosStatus(r.status)) done.add(r.id);
  }
  const since = new Date(now.getTime() - 48 * 3600_000).toISOString();
  const { results: open } = await env.DB.prepare(
    `SELECT id FROM pos_sales WHERE created_at >= ? AND status NOT IN ('completed', 'void')
     ORDER BY fetched_at LIMIT ?`,
  )
    .bind(since, REFRESH_PER_RUN)
    .all<{ id: string }>();
  const ids = [
    ...new Set([...list.filter((o) => !done.has(o.id)).map((o) => o.id), ...open.map((o) => o.id)]),
  ];
  let saved = 0;
  for (const id of ids) if (await savePosSale(env, id, now).catch(() => false)) saved++;
  return saved;
}

// ---------- Histórico: ventas anteriores a la primera guardada

/** Su propio cron (fuera del de cada 15 min, que ya usa muchas llamadas): 6 vueltas por hora. */
export const POS_HISTORY_CRON = '3,13,23,33,43,53 * * * *';
/** Pedidos por vuelta: 1 llamada para la lista y 1 por pedido (Cloudflare gratis permite 50 por vuelta). */
const HISTORY_PER_RUN = 25;
/** Hasta dónde: poco más de un año, para comparar contra el año pasado. */
const HISTORY_DAYS = 400;

/**
 * Pide a PoloTab los pedidos anteriores al más viejo guardado (la lista viene del más nuevo al más viejo y se
 * pagina con `created_before`) y guarda los que falten. Termina al llegar al principio o a `HISTORY_DAYS`.
 */
export async function syncPosHistory(env: Env, now = new Date()): Promise<number> {
  if (!polotabEnabled(env)) return 0;
  const state = await env.DB.prepare('SELECT done_at FROM pos_history WHERE id = 1').first<{
    done_at: string | null;
  }>();
  if (state?.done_at) return 0;
  const oldest = await env.DB.prepare('SELECT id FROM pos_sales ORDER BY created_at ASC LIMIT 1').first<{
    id: string;
  }>();
  // Sin ventas todavía: primero las guarda el cron de cada 15 min (así hay desde dónde ir hacia atrás).
  if (!oldest) return 0;
  const at = now.toISOString();
  const cutoff = new Date(now.getTime() - HISTORY_DAYS * 86_400_000).toISOString();
  const mark = (done: boolean, saved: number, error: string) =>
    env.DB.prepare(
      `INSERT INTO pos_history (id, done_at, checked_at, saved, error) VALUES (1, ?1, ?2, ?3, ?4)
       ON CONFLICT (id) DO UPDATE SET done_at = ?1, checked_at = ?2, saved = saved + ?3, error = ?4`,
    )
      .bind(done ? at : null, at, saved, error)
      .run();
  let list: ReturnType<typeof posSaleList>;
  try {
    list = posSaleList(
      await polotabRequest(
        env,
        `orders/v1/orders?limit=${HISTORY_PER_RUN}&created_before=${oldest.id}`,
        {},
        now.getTime(),
      ),
      at,
    );
  } catch (err) {
    await mark(false, 0, err instanceof Error ? err.message.slice(0, 300) : 'error');
    return 0;
  }
  const wanted = list.filter((o) => o.createdAt >= cutoff);
  if (!wanted.length) {
    await mark(true, 0, '');
    return 0;
  }
  const { results } = await env.DB.prepare(
    `SELECT id FROM pos_sales WHERE id IN (${wanted.map(() => '?').join(',')})`,
  )
    .bind(...wanted.map((o) => o.id))
    .all<{ id: string }>();
  const have = new Set(results.map((r) => r.id));
  let saved = 0;
  for (const o of wanted)
    if (!have.has(o.id) && (await savePosSale(env, o.id, now).catch(() => false))) saved++;
  await mark(wanted.length < list.length, saved, '');
  return saved;
}

/** Para el tablero: si la carga del histórico ya terminó. */
export async function posHistoryDone(db: D1Database): Promise<boolean> {
  const r = await db
    .prepare('SELECT done_at FROM pos_history WHERE id = 1')
    .first<{ done_at: string | null }>();
  return !!r?.done_at;
}

interface SaleRow {
  id: string;
  created_at: string;
  status: string;
  total_cents: number;
  data_json: string;
}

/**
 * Para el admin: guarda lo más reciente y muestra cómo quedaron los pagos de las últimas ventas chicas (hasta
 * $10, como una venta de prueba de $1 o $5 con la terminal «Online») y cuántas ventas hay guardadas.
 */
export async function posPaymentsReport(env: Env, now = new Date()): Promise<string> {
  if (!polotabEnabled(env)) return 'PoloTab no está configurado (falta POLOTAB_API_KEY).';
  await syncPosSales(env, now);
  const { results } = await env.DB.prepare(
    `SELECT id, created_at, status, total_cents, data_json FROM pos_sales
     WHERE total_cents BETWEEN 1 AND ? ORDER BY created_at DESC LIMIT 3`,
  )
    .bind(TEST_SALE_MAX_CENTS)
    .all<SaleRow>();
  const stats = await env.DB.prepare(
    'SELECT COUNT(*) AS n, MIN(created_at) AS first, MAX(created_at) AS last FROM pos_sales',
  ).first<{ n: number; first: string | null; last: string | null }>();
  const range = stats?.first ? ` (del ${stats.first.slice(0, 10)} al ${stats.last?.slice(0, 10)})` : '';
  const head = `Ventas del POS guardadas: ${stats?.n ?? 0}${range}.`;
  if (!results.length)
    return `${head}\nNo encontré ventas de $10 o menos. Cobra una venta de prueba chica (de $1 a $10) con la terminal «Online» y vuelve a tocar el botón.`;
  const sales = results.map(
    (r) =>
      `\nVenta ${r.id.slice(0, 8)} · ${r.created_at} · $${(r.total_cents / 100).toFixed(2)} · ${r.status}\n` +
      describePosPayments(JSON.parse(r.data_json)),
  );
  return [head, ...sales].join('\n');
}

// ---------- Tablero de ventas

/** Minutos que hay que sumar a UTC para tener la hora local (Monterrey: −360, sin horario de verano). */
function offsetMinutes(at: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const p = (k: string) => Number(parts[k]);
  const local = Date.UTC(p('year'), p('month') - 1, p('day'), p('hour'), p('minute'));
  return Math.round((local - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000);
}

/**
 * Ventas completadas de los últimos `days` días locales (hoy incluido): totales contra el periodo anterior, por
 * día, mapa de calor por día de la semana y hora, productos, opciones y formas de pago. Todo se suma en D1.
 */
/** Los últimos `days` días locales (hoy incluido) en UTC, el periodo anterior y el desfase para SQLite. */
export function salesPeriod(env: Env, days: number, now = new Date()) {
  const tz = settingsFor(env).timezone;
  const off = offsetMinutes(now, tz);
  const today = localDate(now, tz);
  const from = addDays(today, -(days - 1));
  const utc = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) - off * 60_000).toISOString();
  return {
    mod: `${off >= 0 ? '+' : ''}${off} minutes`,
    from,
    today,
    start: utc(from),
    end: utc(addDays(today, 1)),
    prevStart: utc(addDays(from, -days)),
  };
}

export async function salesDashboard(env: Env, days: number, now = new Date()): Promise<SalesDashboard> {
  const { mod, from, today, start, end, prevStart } = salesPeriod(env, days, now);
  const db = env.DB;
  const DONE = "status = 'completed' AND created_at >= ?2 AND created_at < ?3";

  const [totals, prev, byDay, heat, top, mods, pay, first, namesRow] = await db.batch<
    Record<string, unknown>
  >([
    db
      .prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS c, COUNT(lines_json) AS l
      FROM pos_sales WHERE ${DONE.replace('?2', '?1').replace('?3', '?2')}`)
      .bind(start, end),
    db
      .prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS c
      FROM pos_sales WHERE ${DONE.replace('?2', '?1').replace('?3', '?2')}`)
      .bind(prevStart, start),
    db
      .prepare(`SELECT date(created_at, ?1) AS d, COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS c
      FROM pos_sales WHERE ${DONE} GROUP BY d ORDER BY d`)
      .bind(mod, start, end),
    db
      .prepare(`SELECT CAST(strftime('%w', created_at, ?1) AS INTEGER) AS w,
      CAST(strftime('%H', created_at, ?1) AS INTEGER) AS h, COUNT(*) AS n
      FROM pos_sales WHERE ${DONE} GROUP BY w, h`)
      .bind(mod, start, end),
    db
      .prepare(`SELECT json_extract(l.value, '$.i') AS i, MAX(json_extract(l.value, '$.n')) AS n,
      SUM(json_extract(l.value, '$.q')) AS q, SUM(json_extract(l.value, '$.c')) AS c,
      COUNT(json_extract(l.value, '$.c')) AS priced, COUNT(*) AS rows
      FROM pos_sales s, json_each(s.lines_json) l WHERE ${DONE.replaceAll('created_at', 's.created_at').replace('status', 's.status')}
      GROUP BY i ORDER BY q DESC, c DESC LIMIT 15`)
      .bind(mod, start, end),
    db
      .prepare(`SELECT json_extract(m.value, '$.i') AS i, MAX(json_extract(m.value, '$.n')) AS n,
      SUM(json_extract(m.value, '$.q')) AS q
      FROM pos_sales s, json_each(s.lines_json) l, json_each(l.value, '$.m') m
      WHERE ${DONE.replaceAll('created_at', 's.created_at').replace('status', 's.status')}
      GROUP BY i ORDER BY q DESC LIMIT 10`)
      .bind(mod, start, end),
    db
      .prepare(`SELECT COALESCE(NULLIF(pay_method, ''), 'sin pago') AS p, COUNT(*) AS n,
      COALESCE(SUM(total_cents), 0) AS c FROM pos_sales WHERE ${DONE} GROUP BY p ORDER BY c DESC`)
      .bind(mod, start, end),
    db.prepare(`SELECT date(MIN(created_at), ?1) AS d FROM pos_sales`).bind(mod),
    db.prepare('SELECT names_json FROM pos_menu WHERE id = 1'),
  ]);

  const row = (r: D1Result<Record<string, unknown>> | undefined) => r?.results[0] ?? {};
  const n = (x: unknown) => (typeof x === 'number' ? x : 0);
  const names = JSON.parse(String(row(namesRow).names_json ?? '{}')) as Record<string, string>;
  const label = (id: unknown, name: unknown) => String(name || names[String(id)] || 'Producto sin nombre');

  const grid = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  for (const r of heat?.results ?? []) {
    const w = (n(r.w) + 6) % 7; // SQLite: 0 = domingo → 0 = lunes
    const h = n(r.h);
    const line = grid[w];
    if (line && h >= 0 && h < 24) line[h] = n(r.n);
  }
  const daily = new Map((byDay?.results ?? []).map((r) => [String(r.d), r]));
  return {
    from,
    to: today,
    days,
    totals: { cents: n(row(totals).c), tickets: n(row(totals).n) },
    prev: { cents: n(row(prev).c), tickets: n(row(prev).n) },
    byDay: Array.from({ length: days }, (_, i) => {
      const date = addDays(from, i);
      const r = daily.get(date);
      return { date, cents: n(r?.c), tickets: n(r?.n) };
    }),
    heat: grid,
    top: (top?.results ?? []).map((r) => ({
      name: label(r.i, r.n),
      qty: n(r.q),
      // Solo si todas sus líneas traen importe; si no, sería un total engañoso.
      cents: n(r.priced) === n(r.rows) ? n(r.c) : null,
    })),
    mods: (mods?.results ?? []).map((r) => ({ name: label(r.i, r.n), qty: n(r.q) })),
    pay: (pay?.results ?? []).map((r) => ({ method: String(r.p), cents: n(r.c), tickets: n(r.n) })),
    withLines: n(row(totals).l),
    firstDay: (row(first).d as string | null) ?? null,
    historyDone: await posHistoryDone(db),
  };
}
