/**
 * Ventas del POS (PoloTab) guardadas para el tablero de números. Cada pedido se guarda completo:
 * - al llegar el webhook `orders.*` de cualquier pedido;
 * - en el cron: los pedidos nuevos desde el último guardado, y los que siguen abiertos se vuelven a pedir.
 */
import { describePosPayments, isFinalPosStatus, posSaleHead, posSaleList } from '@cuadrochico/core';
import type { Env } from './env';
import { polotabEnabled, polotabRequest } from './polotab';

/** Las ventas de prueba que muestra el admin: hasta $10. */
const TEST_SALE_MAX_CENTS = 1000;
/** Pedidos abiertos que se vuelven a pedir por vuelta del cron (para no pasarnos de llamadas). */
const REFRESH_PER_RUN = 5;
/** Pedidos nuevos por vuelta: Cloudflare limita las llamadas por vuelta del cron (lo demás lo guarda el webhook). */
const NEW_PER_RUN = 10;

/** Pide un pedido completo a PoloTab y lo guarda (o actualiza). */
export async function savePosSale(env: Env, id: string, now = new Date()): Promise<boolean> {
  if (!polotabEnabled(env)) return false;
  const raw = await polotabRequest(env, `orders/v1/orders/${id}`, {}, now.getTime());
  const head = posSaleHead(raw, now.toISOString());
  if (!head) return false;
  await env.DB.prepare(
    `INSERT INTO pos_sales (id, created_at, status, total_cents, data_json, fetched_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET status = excluded.status, total_cents = excluded.total_cents,
       data_json = excluded.data_json, fetched_at = excluded.fetched_at`,
  )
    .bind(head.id, head.createdAt, head.status, head.totalCents, JSON.stringify(raw), now.toISOString())
    .run();
  return true;
}

/** Cron: guarda los pedidos nuevos y vuelve a pedir los abiertos de las últimas 48 h. Regresa cuántos guardó. */
export async function syncPosSales(env: Env, now = new Date()): Promise<number> {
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
