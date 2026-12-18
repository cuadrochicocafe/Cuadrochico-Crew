/**
 * Menú digital, etapa 2: pedir y pagar en línea para recoger HOY en la barra.
 *
 * - El cliente arma su pedido en /menu, elige «lo antes posible» o un bloque de 10 minutos (3 pedidos por bloque)
 *   y paga completo con Mercado Pago (sin propina; la comisión la absorbe el café). La hora se aparta 15 minutos.
 * - Con el pago aprobado (webhook de Mercado Pago, o al volver el cliente con el id del pago) pasa a «pagado», le
 *   llega un correo con la liga para seguirlo y entra al POS de PoloTab: ya si es lo antes posible, o 40 minutos
 *   antes de la hora si es para más tarde (cron de 15 min). Se manda como borrador y se publica «en preparación».
 * - Después el POS manda: «listo para recoger» y «entregado» se reflejan en la página del pedido (webhook y cron).
 * - Un gerente cancela desde el admin: se devuelve el pago en Mercado Pago y se anula en el POS.
 *
 * Telegram solo avisa problemas (PoloTab falló, el total no cuadra, pago tarde, anulado en el POS). Las reglas
 * viven en core/pickup.ts; aquí solo red, D1, correos y avisos. Interruptor: PICKUP_ORDERS = "on".
 */
import {
  type AdminPickupOrder,
  type AdminPickupOrdersResponse,
  type ApiError,
  addDays,
  buildPickupPosOrder,
  type CreatePickupResponse,
  type DeletePickupResponse,
  formatMXN,
  localDate,
  PICKUP_ACTIVE,
  PICKUP_RULES,
  type PickupBookings,
  PickupInputSchema,
  type PickupLine,
  type PickupOrderResponse,
  type PickupSlotsResponse,
  type PickupStatus,
  type PublicPickupOrder,
  pickupCartFromLines,
  pickupDay,
  pickupLeadMinutes,
  pickupLineText,
  pickupPublishAt,
  pickupSlotMessage,
  pickupStatusFromPos,
  pickupStatusText,
  pricePickupCart,
  readPosOrder,
  resolvePickupTime,
  type Settings,
} from '@cuadrochico/core';
import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { errText } from './alerts';
import { esc } from './customerMail';
import { type AppEnv, type Env, settingsFor } from './env';
import { sendMail } from './mail';
import { createPreference, feeCents, getPayment, type Payment, refundPayment, toCents } from './mercadopago';
import { orderAccessToken } from './orderLink';
import { PolotabError, polotabEnabled, polotabRequest } from './polotab';
import { orderCatalogNow, publicMenuNow, refreshLiveMenu } from './publicMenu';
import { newOrderCode, safeEqual, sha256Hex } from './security';
import { notifyTeam } from './telegram';
import { verifyTurnstile } from './turnstile';

type C = Context<AppEnv>;

/** Interruptor para pedidos nuevos: PICKUP_ORDERS = "on", con Mercado Pago y PoloTab configurados. */
export function pickupEnabled(env: Env): boolean {
  return (
    env.PICKUP_ORDERS?.trim().toLowerCase() === 'on' &&
    !!env.MP_ACCESS_TOKEN &&
    !!env.MP_WEBHOOK_SECRET &&
    polotabEnabled(env)
  );
}

/** Los pedidos pick-up se reconocen por el prefijo del código (mayoreo usa CC-). */
export const isPickupCode = (code: string) => /^PU-[0-9A-Z]{4,6}$/.test(code);

/** Fila de `pickup_orders`. */
export interface PickupRow {
  code: string;
  token_hash: string;
  status: PickupStatus;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
  pickup_date: string;
  pickup_time: string;
  asap: number;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  notes: string;
  lines_json: string;
  total_cents: number;
  paid_cents: number;
  provider_fee_cents: number | null;
  mp_checkout_url: string | null;
  mp_payment_id: string | null;
  refunded_at: string | null;
  polotab_id: string;
  pos_sent_at: string | null;
  pos_published_at: string | null;
  pos_closed_at: string | null;
  pos_status: string;
  pos_error: string;
  pos_error_alerted: string;
}

const linesOf = (r: PickupRow) => JSON.parse(r.lines_json) as PickupLine[];
const summary = (r: PickupRow) =>
  `${r.code} · ${r.customer_name} · recoge ${r.pickup_time} · ${formatMXN(r.total_cents)}`;

/** Ocupan lugar en su bloque: los pagados sin entregar y los que aún pueden pagarse. */
const HOLDING = `(status IN ('paid', 'preparing', 'ready') OR (status = 'pending_payment' AND expires_at > ?))`;

async function bookingsFor(db: D1Database, date: string, now: Date): Promise<PickupBookings> {
  const { results } = await db
    .prepare(
      `SELECT pickup_time, COUNT(*) AS n FROM pickup_orders WHERE pickup_date = ? AND ${HOLDING}
       GROUP BY pickup_time`,
    )
    .bind(date, now.toISOString())
    .all<{ pickup_time: string; n: number }>();
  return Object.fromEntries(results.map((r) => [r.pickup_time, r.n]));
}

export async function getPickup(db: D1Database, code: string): Promise<PickupRow | null> {
  return db.prepare('SELECT * FROM pickup_orders WHERE code = ?').bind(code).first<PickupRow>();
}

const eventStatement = (db: D1Database, code: string, type: string, detail: string, at = new Date()) =>
  db
    .prepare('INSERT INTO pickup_events (order_code, at, type, detail) VALUES (?, ?, ?, ?)')
    .bind(code, at.toISOString(), type, detail);

const logPickup = (db: D1Database, code: string, type: string, detail: string) =>
  eventStatement(db, code, type, detail).run();

type PickupSet = Partial<Omit<PickupRow, 'code' | 'token_hash' | 'created_at' | 'polotab_id'>>;

async function updatePickup(db: D1Database, code: string, set: PickupSet): Promise<void> {
  const keys = Object.keys(set) as (keyof PickupSet)[];
  if (!keys.length) return;
  await db
    .prepare(`UPDATE pickup_orders SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE code = ?`)
    .bind(...keys.map((k) => set[k] ?? null), code)
    .run();
}

/** Cambia de estado solo si sigue en uno de `from` (otro proceso pudo cambiarlo). */
async function transitionPickup(
  db: D1Database,
  code: string,
  from: readonly PickupStatus[],
  set: PickupSet & { status: PickupStatus },
  detail: string,
  now = new Date(),
): Promise<PickupRow | null> {
  const all: PickupSet = { ...set, updated_at: now.toISOString() };
  const keys = Object.keys(all) as (keyof PickupSet)[];
  const [upd] = await db.batch([
    db
      .prepare(
        `UPDATE pickup_orders SET ${keys.map((k) => `${k} = ?`).join(', ')}
         WHERE code = ? AND status IN (${from.map(() => '?').join(', ')}) RETURNING *`,
      )
      .bind(...keys.map((k) => all[k] ?? null), code, ...from),
  ]);
  const row = (upd?.results?.[0] as PickupRow | undefined) ?? null;
  if (row) await logPickup(db, code, 'status', detail);
  return row;
}

/** Sin pagar y ya vencido cuenta como «sin pago» aunque el cron todavía no lo marque. */
const shownStatus = (r: PickupRow, now: Date): PickupStatus =>
  r.status === 'pending_payment' && r.expires_at && Date.parse(r.expires_at) <= now.getTime()
    ? 'expired'
    : r.status;

export function toPublicPickup(r: PickupRow, settings: Settings, now = new Date()): PublicPickupOrder {
  const status = shownStatus(r, now);
  const text =
    status === 'cancelled' && !r.mp_payment_id
      ? {
          title: 'Pedido borrado',
          detail: 'Se borró antes de pagarlo: no se te cobró nada y se liberó la hora.',
        }
      : pickupStatusText(status, r.pickup_time);
  return {
    code: r.code,
    status,
    statusTitle: text.title,
    statusDetail: text.detail,
    createdAt: r.created_at,
    date: r.pickup_date,
    time: r.pickup_time,
    customerName: r.customer_name,
    lines: linesOf(r).map((l) => ({
      name: l.name,
      qty: l.qty,
      optionsLabel: l.optionsLabel,
      lineCents: l.lineCents,
    })),
    totalCents: r.total_cents,
    checkoutUrl: status === 'pending_payment' ? r.mp_checkout_url : null,
    expiresAt: status === 'pending_payment' ? r.expires_at : null,
    pickupAddress: settings.fulfillment.pickup.address,
  };
}

function toAdminPickup(
  r: PickupRow,
  events: { at: string; type: string; detail: string }[],
  settings: Settings,
  now: Date,
): AdminPickupOrder {
  return {
    ...toPublicPickup(r, settings, now),
    customerPhone: r.customer_phone,
    customerEmail: r.customer_email,
    notes: r.notes,
    mpPaymentId: r.mp_payment_id,
    posError: r.pos_error,
    posStage: r.pos_closed_at
      ? 'closed'
      : r.pos_published_at
        ? 'published'
        : PICKUP_ACTIVE.includes(r.status)
          ? 'waiting'
          : null,
    events,
  };
}

/** Liga del pedido para el cliente (página de estado), o null si no se puede volver a armar. */
async function pickupLink(env: Env, r: PickupRow, origin = env.PUBLIC_URL): Promise<string | null> {
  if (!env.ADMIN_TOKEN || !origin) return null;
  const token = await orderAccessToken(env, r.code);
  if (!safeEqual(await sha256Hex(token), r.token_hash)) return null;
  return pickupUrl(origin, r.code, token);
}

const pickupUrl = (origin: string, code: string, token: string) =>
  `${origin.replace(/\/+$/, '')}/pickup/${encodeURIComponent(code)}?t=${token}`;

// ---------- Correos al cliente (pagado y listo)

async function mailCustomer(env: Env, r: PickupRow, kind: 'paid' | 'ready'): Promise<void> {
  const link = await pickupLink(env, r);
  const name = r.customer_name.trim().split(/\s+/)[0] ?? '';
  const lines = linesOf(r).map(pickupLineText);
  const settings = settingsFor(env);
  const subject =
    kind === 'paid'
      ? `Pedido ${r.code} · recoge hoy a las ${r.pickup_time}`
      : `¡Tu pedido ${r.code} está listo!`;
  const intro =
    kind === 'paid'
      ? `¡Gracias, ${name}! Recibimos tu pago. Recoge tu pedido hoy a las ${r.pickup_time} en la barra.`
      : `${name}, tu pedido ya está listo. Pasa a la barra y di tu nombre o tu código ${r.code}.`;
  const text = [
    intro,
    '',
    ...lines,
    `Total pagado: ${formatMXN(r.total_cents)}`,
    '',
    `Dónde: ${settings.fulfillment.pickup.address}`,
    link ? `Sigue tu pedido aquí: ${link}` : '',
  ]
    .filter((x, i, a) => x || a[i - 1])
    .join('\n');
  const html = `<p>${esc(intro)}</p><ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
<p><strong>Total pagado: ${esc(formatMXN(r.total_cents))}</strong></p>
<p>Dónde: ${esc(settings.fulfillment.pickup.address)}</p>${
    link ? `<p><a href="${esc(link)}">Ver cómo va tu pedido</a></p>` : ''
  }`;
  const problem = await sendMail(env, { to: r.customer_email, subject, text, html });
  await logPickup(
    env.DB,
    r.code,
    'email',
    problem ? `correo de ${kind} no salió: ${problem}` : `correo de ${kind}`,
  );
}

// ---------- Pago

/**
 * Aplica un pago de Mercado Pago a su pedido pick-up. Regresa el pedido ya pagado (y si llegó tarde) para correr
 * después los efectos (`afterPickupPaid`), o null si no hay nada que hacer.
 */
export async function applyPickupPayment(
  env: Env,
  payment: Payment,
  now = new Date(),
): Promise<{ row: PickupRow; late: boolean } | null> {
  const r = await getPickup(env.DB, payment.external_reference ?? '');
  if (!r) return null;
  const paid = toCents(payment.transaction_amount);
  const detail = `pago ${payment.id}: ${payment.status}, ${paid} centavos`;
  if (payment.status !== 'approved') {
    await logPickup(env.DB, r.code, 'mp_payment', detail);
    return null;
  }
  if (r.mp_payment_id === String(payment.id)) return null; // reintento ya procesado
  if (r.status === 'cancelled' && !r.mp_payment_id && !r.refunded_at)
    return await refundDeleted(env, r, payment, detail, now);
  if (paid < r.total_cents || (r.status !== 'pending_payment' && r.status !== 'expired')) {
    const why = paid < r.total_cents ? `se esperaban ${r.total_cents}` : `estado ${r.status}`;
    await logPickup(env.DB, r.code, 'payment_unexpected', `${detail}; ${why}`);
    await notifyTeam(
      env,
      `⚠️ Llegó un pago de Mercado Pago que no cuadra con el pick-up ${summary(r)} (${why}). Revísalo en Mercado Pago y devuélvelo si hace falta.`,
    );
    return null;
  }
  const row = await transitionPickup(
    env.DB,
    r.code,
    ['pending_payment', 'expired'],
    {
      status: 'paid',
      paid_cents: paid,
      provider_fee_cents: feeCents(payment),
      mp_payment_id: String(payment.id),
      expires_at: null,
    },
    `${r.status} → paid (Mercado Pago, ${detail})`,
    now,
  );
  return row ? { row, late: shownStatus(r, now) === 'expired' } : null;
}

/**
 * Pagó un pedido que ya había borrado (la liga de Mercado Pago seguía abierta en otra pestaña): se le devuelve
 * solo y se avisa al equipo. El pedido sigue cancelado.
 */
async function refundDeleted(env: Env, r: PickupRow, payment: Payment, detail: string, now: Date) {
  try {
    await refundPayment(env.MP_ACCESS_TOKEN ?? '', String(payment.id), `refund-${r.code}-${payment.id}`);
    await updatePickup(env.DB, r.code, { refunded_at: now.toISOString(), updated_at: now.toISOString() });
    await logPickup(env.DB, r.code, 'refund', `${detail}; pagó un pedido borrado, se devolvió solo`);
    await notifyTeam(
      env,
      `↩️ Pagaron el pick-up ${summary(r)} después de borrarlo. Ya se devolvió el pago en Mercado Pago; no hay que prepararlo.`,
    );
  } catch (err) {
    await logPickup(env.DB, r.code, 'payment_unexpected', `${detail}; pedido borrado; devolución falló`);
    await notifyTeam(
      env,
      `⚠️ Pagaron el pick-up ${summary(r)} después de borrarlo y no se pudo devolver solo (${errText(err)}). Devuélvelo en Mercado Pago.`,
    );
  }
  return null;
}

/** Después de pagar: correo con la liga, al POS (si ya toca) y aviso si pagó después de vencer el apartado. */
export async function afterPickupPaid(env: Env, row: PickupRow, late: boolean): Promise<void> {
  if (late)
    await notifyTeam(
      env,
      `⚠️ El pick-up ${summary(row)} se pagó después de vencer su apartado: puede que su bloque ya tenga 3 pedidos. Revisa que alcance a salir a tiempo.`,
    );
  await mailCustomer(env, row, 'paid').catch((err) => console.error('correo pick-up', err));
  await syncPickupOrder(env, row.code);
}

// ---------- POS

async function recordPosError(env: Env, r: PickupRow, error: string) {
  await updatePickup(env.DB, r.code, { pos_error: error });
  if (r.pos_error_alerted === error) return;
  await logPickup(env.DB, r.code, 'polotab_error', error);
  const sent = await notifyTeam(
    env,
    `⚠️ PoloTab falló con el pick-up ${summary(r)}:\n${error}\nSe reintenta cada 15 minutos. Si no aparece en el POS, captúralo a mano (ya está pagado con Mercado Pago).`,
  );
  if (sent) await updatePickup(env.DB, r.code, { pos_error_alerted: error });
}

const readFromPos = (env: Env, r: PickupRow) =>
  polotabRequest(env, `orders/v1/orders/${r.polotab_id}`).then(readPosOrder, (err) => {
    if (err instanceof PolotabError && err.status === 404) return null;
    throw err;
  });

/**
 * Pone al día un pedido pick-up en el POS: lo manda y publica cuando toca, refleja lo que diga el POS o lo anula si
 * se canceló. Lo llaman el pago, el cron, el webhook de PoloTab y el admin (`publishNow`). Idempotente.
 */
export async function syncPickupOrder(
  env: Env,
  code: string,
  now = new Date(),
  { publishNow = false } = {},
): Promise<void> {
  if (!polotabEnabled(env)) return;
  const r = await getPickup(env.DB, code);
  if (!r || r.pos_closed_at) return;
  const settings = settingsFor(env);
  try {
    if (r.status === 'cancelled' || r.status === 'expired') {
      if (r.pos_sent_at) await cancelInPos(env, r, now);
      return;
    }
    if (!PICKUP_ACTIVE.includes(r.status)) return;
    if (r.pos_published_at) return await reflectFromPos(env, r, now);
    const lead = pickupLeadMinutes(linesOf(r), r.total_cents);
    const due = now >= pickupPublishAt({ date: r.pickup_date, time: r.pickup_time }, settings, lead);
    if (!publishNow && !due) return;
    await sendAndPublish(env, r, settings, now);
  } catch (err) {
    console.error('pick-up al POS', code, err);
    await recordPosError(env, r, errText(err));
  }
}

async function sendAndPublish(env: Env, r: PickupRow, settings: Settings, now: Date) {
  const nowIso = now.toISOString();
  // Si una publicación anterior se cortó a medias, reenviar el borrador lo regresaría a «en carrito».
  const current = r.pos_sent_at ? await readFromPos(env, r) : null;
  if (!current || current.status === 'draft') {
    if (!current) {
      const body = buildPickupPosOrder(
        {
          code: r.code,
          polotabId: r.polotab_id,
          customerName: r.customer_name,
          customerPhone: r.customer_phone,
          notes: r.notes,
          date: r.pickup_date,
          time: r.pickup_time,
          lines: linesOf(r),
          totalCents: r.total_cents,
          mpPaymentId: r.mp_payment_id ?? r.code,
        },
        settings.timezone,
      );
      await polotabRequest(env, 'orders/v1/orders', { method: 'POST', json: body }, now.getTime());
      await updatePickup(env.DB, r.code, { pos_sent_at: nowIso, pos_status: 'draft' });
    }
    await polotabRequest(
      env,
      `orders/v1/orders/${r.polotab_id}/publish`,
      { method: 'POST', json: { status: 'in_progress' } },
      now.getTime(),
    );
  }
  await updatePickup(env.DB, r.code, {
    pos_published_at: nowIso,
    pos_status: current && current.status !== 'draft' ? current.status : 'in_progress',
    pos_error: '',
    pos_error_alerted: '',
  });
  await logPickup(env.DB, r.code, 'polotab_published', 'en el POS');
  await transitionPickup(
    env.DB,
    r.code,
    ['paid'],
    { status: 'preparing' },
    'paid → preparing (en el POS)',
    now,
  );
  // Ya publicado, PoloTab suma las líneas: el total tiene que ser exactamente lo cobrado.
  const pos = await readFromPos(env, r).catch(() => null);
  if (pos?.totalCents != null && pos.totalCents !== r.total_cents) {
    const diff = `PoloTab calcula ${formatMXN(pos.totalCents)} y se cobraron ${formatMXN(r.total_cents)}.`;
    await logPickup(env.DB, r.code, 'polotab_error', diff);
    await notifyTeam(env, `⚠️ El pick-up ${summary(r)} ya está en el POS, pero ${diff} Revisa el ticket.`);
  }
}

async function reflectFromPos(env: Env, r: PickupRow, now: Date) {
  const pos = await readFromPos(env, r);
  if (!pos) throw new Error('El pedido ya no está en PoloTab.');
  if (pos.status === 'void' && r.pos_status !== 'void')
    await notifyTeam(
      env,
      `⚠️ Anularon en el POS el pick-up ${summary(r)}, que ya está pagado con Mercado Pago. Si no se va a entregar, cancélalo en el admin para devolver el dinero.`,
    );
  if (pos.status !== r.pos_status || r.pos_error)
    await updatePickup(env.DB, r.code, { pos_status: pos.status, pos_error: '', pos_error_alerted: '' });
  const next = pickupStatusFromPos(pos, r.status);
  if (!next) return;
  const row = await transitionPickup(
    env.DB,
    r.code,
    [r.status],
    { status: next },
    `${r.status} → ${next} (POS)`,
    now,
  );
  if (row && next === 'ready') await mailCustomer(env, row, 'ready').catch((err) => console.error(err));
}

async function cancelInPos(env: Env, r: PickupRow, now: Date) {
  let detail: string;
  if (r.pos_published_at) {
    await polotabRequest(
      env,
      `orders/v1/orders/${r.polotab_id}/void`,
      { method: 'POST', json: { voidReason: 'Pick-up cancelado (pago devuelto)' } },
      now.getTime(),
    );
    detail = 'anulado en el POS';
  } else {
    try {
      await polotabRequest(env, `orders/v1/orders/${r.polotab_id}`, { method: 'DELETE' }, now.getTime());
    } catch (err) {
      if (!(err instanceof PolotabError && err.status === 404)) throw err;
    }
    detail = 'borrador eliminado del POS';
  }
  await updatePickup(env.DB, r.code, {
    pos_closed_at: now.toISOString(),
    pos_error: '',
    pos_error_alerted: '',
  });
  await logPickup(env.DB, r.code, 'polotab_closed', detail);
}

/** Cron: vence los que no se pagaron y pone al día en el POS los de hoy (y los cancelados que falte anular). */
export async function syncPickupOrders(env: Env, now = new Date()): Promise<void> {
  // Sin PoloTab nunca hubo pedidos pick-up (los pide pickupEnabled).
  if (!polotabEnabled(env)) return;
  const nowIso = now.toISOString();
  const { results: expired } = await env.DB.prepare(
    `UPDATE pickup_orders SET status = 'expired', updated_at = ?
     WHERE status = 'pending_payment' AND expires_at <= ? RETURNING code`,
  )
    .bind(nowIso, nowIso)
    .all<{ code: string }>();
  if (expired.length)
    await env.DB.batch(
      expired.map((e) =>
        eventStatement(env.DB, e.code, 'status', 'pending_payment → expired (sin pago)', now),
      ),
    );
  const since = addDays(localDate(now, settingsFor(env).timezone), -1);
  const { results } = await env.DB.prepare(
    `SELECT code FROM pickup_orders
     WHERE (status IN ('paid', 'preparing', 'ready') AND pickup_date >= ?)
        OR (status IN ('cancelled', 'expired') AND pos_sent_at IS NOT NULL AND pos_closed_at IS NULL)
     ORDER BY pickup_date, pickup_time LIMIT 100`,
  )
    .bind(since)
    .all<{ code: string }>();
  for (const { code } of results) await syncPickupOrder(env, code, now);
}

/** Webhook `orders.*` de PoloTab: si es un pick-up, se vuelve a leer del POS. */
export async function onPickupPosEvent(env: Env, polotabId: string): Promise<void> {
  const row = await env.DB.prepare('SELECT code FROM pickup_orders WHERE polotab_id = ?')
    .bind(polotabId)
    .first<{ code: string }>();
  if (row) await syncPickupOrder(env, row.code);
}

// ---------- Rutas

const fail = (c: C, status: 400 | 403 | 404 | 409 | 422 | 429 | 502 | 503, body: ApiError) =>
  c.json(body, status);

function background(c: C, p: Promise<unknown>) {
  const safe = p.catch((err) => console.error('pick-up', err));
  try {
    c.executionCtx.waitUntil(safe);
  } catch {
    // Sin ExecutionContext: corre igual.
  }
}

const OFF_MESSAGE = 'Los pedidos en línea están apagados por ahora. Pídelo en la barra.';

async function uniqueCode(db: D1Database): Promise<string> {
  for (let i = 0; i < 8; i++) {
    const code = newOrderCode(i < 5 ? 4 : 5, 'PU');
    if (!(await db.prepare('SELECT 1 FROM pickup_orders WHERE code = ?').bind(code).first())) return code;
  }
  throw new Error('No se pudo generar un código de pedido único');
}

export const pickupRoutes = new Hono<AppEnv>();

const SlotsQuery = z.object({
  lead: z.coerce.number().int().min(0).max(180).default(PICKUP_RULES.leadMinutes),
});

pickupRoutes.get('/horarios', async (c) => {
  const enabled = pickupEnabled(c.env);
  const query = SlotsQuery.safeParse(c.req.query());
  if (!enabled || !query.success) {
    const body: PickupSlotsResponse = { enabled, day: null, message: enabled ? null : OFF_MESSAGE };
    return c.json(body);
  }
  const settings = settingsFor(c.env);
  const now = new Date();
  const day = pickupDay(
    now,
    settings,
    // Nunca menos que lo mínimo, aunque la página mande otra cosa (al pagar se vuelve a calcular).
    Math.max(PICKUP_RULES.leadMinutes, query.data.lead),
    await bookingsFor(c.env.DB, localDate(now, settings.timezone), now),
  );
  const body: PickupSlotsResponse = {
    enabled,
    day,
    message: day.problem ? pickupSlotMessage(day.problem, day.holiday) : null,
  };
  return c.json(body);
});

pickupRoutes.post('/', async (c) => {
  const env = c.env;
  if (!pickupEnabled(env)) return fail(c, 409, { error: 'locked', message: OFF_MESSAGE });
  const parsed = PickupInputSchema.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success)
    return fail(c, 400, {
      error: 'validation',
      issues: parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message })),
    });
  const input = parsed.data;
  if (
    env.TURNSTILE_SECRET &&
    !(await verifyTurnstile(
      env.TURNSTILE_SECRET,
      input.captchaToken,
      c.req.header('cf-connecting-ip') ?? null,
    ))
  )
    return fail(c, 400, {
      error: 'captcha',
      message: 'No pudimos verificar que no eres un robot. Recarga la página o pídelo en la barra.',
    });

  const now = new Date();
  const nowIso = now.toISOString();
  const pending = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM pickup_orders WHERE status = 'pending_payment' AND expires_at > ?
       AND (customer_email = ? OR customer_phone = ?)`,
  )
    .bind(nowIso, input.customer.email, input.customer.phone)
    .first<{ n: number }>();
  if ((pending?.n ?? 0) >= PICKUP_RULES.maxPendingPerCustomer)
    return fail(c, 429, {
      error: 'too_many_pending',
      message: `Ya tienes pedidos esperando el pago. Termina de pagarlos o espera ${PICKUP_RULES.holdMinutes} minutos.`,
    });

  // El precio lo pone el servidor, con el menú de ahora (lo agotado incluido) y los datos del POS.
  // Lo que se agotó o desactivó hace un momento en el POS ya no se cobra.
  await refreshLiveMenu(env, now, (p) => background(c, p)).catch((err) => console.error('menú en vivo', err));
  const [menu, catalog] = await Promise.all([publicMenuNow(env.DB, now), orderCatalogNow(env.DB)]);
  if (!menu || !catalog) return fail(c, 503, { error: 'locked', message: OFF_MESSAGE });
  const cart = pricePickupCart(input.lines, menu, catalog);
  if (!cart.ok) return fail(c, 422, { error: 'quote', messages: cart.errors });

  const settings = settingsFor(env);
  const date = localDate(now, settings.timezone);
  const slot = resolvePickupTime(
    input.time,
    now,
    settings,
    cart.leadMinutes,
    await bookingsFor(env.DB, date, now),
  );
  if (!slot.ok)
    return fail(c, 409, {
      error: 'pickup_slot',
      problem: slot.problem,
      message: pickupSlotMessage(slot.problem),
    });

  const code = await uniqueCode(env.DB);
  const token = await orderAccessToken(env, code);
  const expiresAt = new Date(now.getTime() + PICKUP_RULES.holdMinutes * 60_000).toISOString();
  // Se guarda primero (con el cupo revisado en la misma consulta) y luego se pide la liga de pago.
  const ins = await env.DB.prepare(
    `INSERT INTO pickup_orders (code, token_hash, status, created_at, updated_at, expires_at, pickup_date,
       pickup_time, asap, customer_name, customer_phone, customer_email, notes, lines_json, total_cents, polotab_id)
     SELECT ?, ?, 'pending_payment', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
     WHERE (SELECT COUNT(*) FROM pickup_orders WHERE pickup_date = ? AND pickup_time = ? AND ${HOLDING}) < ?`,
  )
    .bind(
      code,
      await sha256Hex(token),
      nowIso,
      nowIso,
      expiresAt,
      date,
      slot.time,
      input.time === 'asap' ? 1 : 0,
      input.customer.name,
      input.customer.phone,
      input.customer.email,
      input.notes,
      JSON.stringify(cart.lines),
      cart.totalCents,
      crypto.randomUUID(),
      date,
      slot.time,
      nowIso,
      PICKUP_RULES.ordersPerBlock,
    )
    .run();
  if (!ins.meta.changes)
    return fail(c, 409, {
      error: 'pickup_slot',
      problem: 'slot_full',
      message: pickupSlotMessage('slot_full'),
    });
  await logPickup(
    env.DB,
    code,
    'created',
    `${cart.units} piezas · ${formatMXN(cart.totalCents)} · recoge ${slot.time}${input.time === 'asap' ? ' (lo antes posible)' : ''}`,
  );

  const origin = new URL(c.req.url).origin;
  let checkoutUrl: string;
  try {
    checkoutUrl = await createPreference(env.MP_ACCESS_TOKEN ?? '', {
      code,
      title: `Pick-up ${code} · ${settings.businessName}`,
      amountCents: cart.totalCents,
      backUrl: pickupUrl(origin, code, token),
      notificationUrl: `${origin}/api/webhooks/mercadopago`,
      expiresAt,
    });
  } catch (err) {
    console.error('mercadopago pick-up', err);
    await transitionPickup(
      env.DB,
      code,
      ['pending_payment'],
      { status: 'expired' },
      'Mercado Pago no respondió',
    );
    return fail(c, 502, {
      error: 'payment_provider',
      message: 'Mercado Pago no respondió. Intenta de nuevo en un momento.',
    });
  }
  await updatePickup(env.DB, code, { mp_checkout_url: checkoutUrl });
  const body: CreatePickupResponse = { code, accessToken: token, checkoutUrl };
  return c.json(body, 201);
});

/**
 * Página del pedido. Al volver de Mercado Pago trae `payment_id`: si el webhook todavía no llega, se consulta el
 * pago ahí mismo (a Mercado Pago, nunca se cree lo que diga la URL) para que el cliente vea «pagado» enseguida.
 */
pickupRoutes.get('/:code', async (c) => {
  const env = c.env;
  const code = c.req.param('code').toUpperCase();
  const token = c.req.query('t') ?? '';
  let r = token && isPickupCode(code) ? await getPickup(env.DB, code) : null;
  if (!r || !safeEqual(await sha256Hex(token), r.token_hash)) return fail(c, 404, { error: 'not_found' });
  const paymentId = c.req.query('payment_id') ?? '';
  if (
    (r.status === 'pending_payment' || r.status === 'expired') &&
    /^\d{1,20}$/.test(paymentId) &&
    env.MP_ACCESS_TOKEN
  ) {
    try {
      const payment = await getPayment(env.MP_ACCESS_TOKEN, paymentId);
      if (payment.external_reference === r.code) {
        const done = await applyPickupPayment(env, payment);
        if (done) {
          r = done.row;
          background(c, afterPickupPaid(env, done.row, done.late));
        }
      }
    } catch (err) {
      console.error('pago al volver', err);
    }
  }
  const body: PickupOrderResponse = { order: toPublicPickup(r, settingsFor(env)) };
  return c.json(body);
});

/**
 * El cliente borra un pedido que no ha pagado (o lo borra para cambiarlo: regresa lo que tenía para el carrito).
 * Libera su hora. Uno pagado no se borra aquí: eso es cancelar y devolver, y solo lo hace un gerente.
 */
pickupRoutes.post('/:code/borrar', async (c) => {
  const env = c.env;
  const code = c.req.param('code').toUpperCase();
  const token = c.req.query('t') ?? '';
  const r = token && isPickupCode(code) ? await getPickup(env.DB, code) : null;
  if (!r || !safeEqual(await sha256Hex(token), r.token_hash)) return fail(c, 404, { error: 'not_found' });
  const now = new Date();
  const row =
    r.status === 'cancelled' && !r.mp_payment_id
      ? r // ya estaba borrado (doble clic): igual regresa el carrito
      : await transitionPickup(
          env.DB,
          code,
          ['pending_payment', 'expired'],
          { status: 'cancelled', expires_at: null },
          `${r.status} → cancelled (lo borró el cliente sin pagar)`,
          now,
        );
  if (!row)
    return fail(c, 409, {
      error: 'locked',
      message:
        'Este pedido ya está pagado: no se puede borrar aquí. Si necesitas cambiarlo, avísanos en la barra.',
    });
  const settings = settingsFor(env);
  const body: DeletePickupResponse = {
    order: toPublicPickup(row, settings, now),
    cart: pickupCartFromLines(linesOf(row), await publicMenuNow(env.DB, now)),
  };
  return c.json(body);
});

// ---------- Admin (montado bajo /api/admin/pickup, después del login)

export const adminPickupRoutes = new Hono<AppEnv>();

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function adminList(env: Env, rows: PickupRow[]): Promise<AdminPickupOrder[]> {
  const events = new Map<string, { at: string; type: string; detail: string }[]>();
  for (let i = 0; i < rows.length; i += 90) {
    const chunk = rows.slice(i, i + 90).map((r) => r.code);
    if (!chunk.length) continue;
    const { results } = await env.DB.prepare(
      `SELECT order_code, at, type, detail FROM pickup_events
       WHERE order_code IN (${chunk.map(() => '?').join(', ')}) ORDER BY id`,
    )
      .bind(...chunk)
      .all<{ order_code: string; at: string; type: string; detail: string }>();
    for (const { order_code, ...e } of results)
      events.set(order_code, [...(events.get(order_code) ?? []), e]);
  }
  const settings = settingsFor(env);
  const now = new Date();
  return rows.map((r) => toAdminPickup(r, events.get(r.code) ?? [], settings, now));
}

adminPickupRoutes.get('/', async (c) => {
  const settings = settingsFor(c.env);
  const q = c.req.query('date');
  const date = q && isoDate.safeParse(q).success ? q : localDate(new Date(), settings.timezone);
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM pickup_orders WHERE pickup_date = ? AND status != 'expired'
     ORDER BY pickup_time, created_at LIMIT 300`,
  )
    .bind(date)
    .all<PickupRow>();
  const body: AdminPickupOrdersResponse = { orders: await adminList(c.env, results) };
  return c.json(body);
});

/** Cancela: devuelve el pago completo en Mercado Pago y lo quita del POS. Solo gerentes. */
adminPickupRoutes.post('/:code/cancel', async (c) => {
  const env = c.env;
  const actor = c.get('actor');
  if (actor.role !== 'manager')
    return fail(c, 403, { error: 'forbidden', message: 'Solo un gerente puede cancelar y devolver pagos.' });
  const code = c.req.param('code').toUpperCase();
  const r = await getPickup(env.DB, code);
  if (!r) return fail(c, 404, { error: 'not_found' });
  if (r.status === 'completed')
    return fail(c, 409, { error: 'locked', message: 'Ya se entregó: no se puede cancelar desde aquí.' });
  if (r.status !== 'cancelled') {
    const now = new Date();
    let refunded = false;
    if (r.mp_payment_id && !r.refunded_at && r.paid_cents > 0) {
      try {
        await refundPayment(env.MP_ACCESS_TOKEN ?? '', r.mp_payment_id, `refund-${r.code}`);
        refunded = true;
      } catch (err) {
        console.error('reembolso pick-up', err);
        return fail(c, 502, {
          error: 'payment_provider',
          message: `Mercado Pago no hizo la devolución (${errText(err).slice(0, 160)}). No se canceló: intenta de nuevo.`,
        });
      }
    }
    const row = await transitionPickup(
      env.DB,
      code,
      ['pending_payment', 'expired', 'paid', 'preparing', 'ready'],
      { status: 'cancelled', ...(refunded ? { refunded_at: now.toISOString() } : {}) },
      `${r.status} → cancelled (${actor.name}${refunded ? `; devueltos ${formatMXN(r.paid_cents)} en Mercado Pago` : ''})`,
      now,
    );
    if (!row)
      return fail(c, 409, { error: 'locked', message: 'El pedido cambió mientras lo cancelabas. Recarga.' });
    await syncPickupOrder(env, code, now);
  }
  const [order] = await adminList(env, [(await getPickup(env.DB, code)) ?? r]);
  return c.json({ order });
});

/** Manda al POS ya (o reintenta si falló). Solo gerentes. */
adminPickupRoutes.post('/:code/pos', async (c) => {
  const env = c.env;
  if (c.get('actor').role !== 'manager')
    return fail(c, 403, { error: 'forbidden', message: 'Solo un gerente puede mandarlo al POS.' });
  const code = c.req.param('code').toUpperCase();
  const r = await getPickup(env.DB, code);
  if (!r) return fail(c, 404, { error: 'not_found' });
  if (!PICKUP_ACTIVE.includes(r.status) || r.pos_published_at)
    return fail(c, 409, {
      error: 'locked',
      message: 'Solo se mandan pedidos pagados que aún no están en el POS.',
    });
  await syncPickupOrder(env, code, new Date(), { publishNow: true });
  const [order] = await adminList(env, [(await getPickup(env.DB, code)) ?? r]);
  return c.json({ order });
});

/** Para «Estado de la configuración». */
export async function pickupStatusLine(env: Env): Promise<string> {
  if (!pickupEnabled(env)) {
    const missing = [
      env.PICKUP_ORDERS?.trim().toLowerCase() === 'on' ? '' : 'PICKUP_ORDERS = "on"',
      env.MP_ACCESS_TOKEN && env.MP_WEBHOOK_SECRET ? '' : 'Mercado Pago',
      polotabEnabled(env) ? '' : 'PoloTab',
    ].filter(Boolean);
    return `Apagado. Falta: ${missing.join(', ')}.`;
  }
  const today = localDate(new Date(), settingsFor(env).timezone);
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n, SUM(CASE WHEN pos_error != '' THEN 1 ELSE 0 END) AS errs FROM pickup_orders
     WHERE pickup_date = ? AND status IN ('paid', 'preparing', 'ready', 'completed')`,
  )
    .bind(today)
    .first<{ n: number; errs: number | null }>();
  return `Encendido. Hoy: ${row?.n ?? 0} pedidos pagados${row?.errs ? `, ${row.errs} con error en el POS` : ''}.`;
}
