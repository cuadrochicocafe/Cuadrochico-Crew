import { dailySummary, localDate, type SummaryOrder, weeklyNumbersText } from '@cuadrochico/core';
import { type Env, settingsFor } from './env';
import { marginDashboard } from './margins';
import type { OrderRow } from './orders';
import { pausedDigestText } from './polotabPauses';
import { salesDashboard } from './posSales';
import { teamDigestText } from './teamAlerts';
import { notifyOwners, notifyTeam } from './telegram';

/** Cron del resumen diario (7:31 en Monterrey = 13:31 UTC; Monterrey ya no cambia de horario). */
export const DAILY_SUMMARY_CRON = '31 13 * * *';

/** Texto del resumen del día (pedidos y equipo), o null si no hay nada que contar. */
export async function dailySummaryText(env: Env, now = new Date()): Promise<string | null> {
  const settings = settingsFor(env);
  const today = localDate(now, settings.timezone);
  const { results } = await env.DB.prepare(
    `SELECT * FROM orders
     WHERE slot_date >= ? AND (status IN ('confirmed', 'ready') OR (status = 'pending_payment' AND expires_at > ?))
     ORDER BY slot_date, slot_time LIMIT 500`,
  )
    .bind(today, now.toISOString())
    .all<OrderRow>();
  const orders: SummaryOrder[] = results.map((r) => ({
    code: r.code,
    status: r.status,
    slot: { date: r.slot_date, time: r.slot_time },
    drinks: r.drinks,
    customerName: r.customer_name,
    totalCents: r.total_cents,
    paidCents: r.paid_cents,
    paymentMethod: r.payment_method,
    proofUploadedAt: r.proof_uploaded_at,
    expiresAt: r.expires_at,
  }));
  const ordersText = dailySummary(orders, now, settings);
  // La parte del equipo y la del POS no deben tumbar la de pedidos.
  const safe = (p: Promise<string | null>, what: string) =>
    p.catch((err) => {
      console.error(what, err);
      return null;
    });
  const [team, paused] = await Promise.all([
    safe(teamDigestText(env, now), 'resumen del equipo'),
    safe(pausedDigestText(env, now), 'resumen de pausas del POS'),
  ]);
  const extra = [team, paused].filter(Boolean).join('\n\n') || null;
  const text =
    ordersText && extra
      ? `${ordersText}\n\n${extra}`
      : (ordersText ?? (extra ? `☀️ Buenos días\n\n${extra}` : null));
  return text;
}

/** Manda al chat del equipo el resumen del día. Regresa el texto enviado, o null si no había nada. */
export async function sendDailySummary(env: Env, now = new Date()): Promise<string | null> {
  const text = await dailySummaryText(env, now);
  if (text) await notifyTeam(env, text);
  return text;
}

/**
 * Resumen semanal de números: la semana que terminó ayer (de lunes a domingo si se manda el lunes). El margen
 * es opcional: si falla, sale lo de ventas.
 */
export async function weeklyNumbers(env: Env, now = new Date()): Promise<string> {
  const yesterday = new Date(now.getTime() - 86_400_000);
  const [sales, margin] = await Promise.all([
    salesDashboard(env, 7, yesterday),
    marginDashboard(env, 7, yesterday).catch((err) => {
      console.error('margen semanal', err);
      return null;
    }),
  ]);
  return weeklyNumbersText(sales, margin);
}

/** Los lunes, con el resumen de las 7:31: manda los números de la semana al chat de dueños (si está). */
export async function sendWeeklyNumbers(env: Env, now = new Date()): Promise<boolean> {
  if (!env.TELEGRAM_OWNERS_CHAT_ID) return false;
  const today = localDate(now, settingsFor(env).timezone);
  // 1 = lunes (la fecha local a mediodía UTC no cambia de día).
  if (new Date(`${today}T12:00:00Z`).getUTCDay() !== 1) return false;
  return notifyOwners(env, await weeklyNumbers(env, now));
}
