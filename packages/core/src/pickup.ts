/*
 * Menú digital, etapa 2: pedir y pagar en línea para recoger HOY en la barra. Aquí solo reglas (sin red ni D1):
 * - horarios de hoy en bloques de 10 minutos, con cupo de pedidos por bloque;
 * - «lo antes posible» = el primer bloque con lugar después del tiempo de preparación;
 * - validar el carrito contra el menú (con lo agotado) y ponerle precio con los datos del POS;
 * - armar el pedido que se manda al POS (pagado completo con Mercado Pago, sin propina ni descuentos).
 * Todo en centavos enteros; horas locales del negocio.
 */
import { z } from 'zod';
import { derivedUuid, type PolotabOrderBody } from './polotab';
import { formatMXN } from './pricing';
import type { MenuSelection, OrderCatalog, PosModifierRef, PublicItem, PublicMenu } from './publicMenu';
import { closedHoliday, localDate, weekdayOf, zonedToUtc } from './schedule';
import { PhoneSchema, type Settings } from './schema';

export const PICKUP_RULES = {
  /** Los horarios para recoger van de 10 en 10 minutos. */
  blockMinutes: 10,
  /** Pedidos en línea por bloque (los de la barra no cuentan). */
  ordersPerBlock: 3,
  /** El último bloque para recoger es esto antes de cerrar. */
  lastPickupBeforeCloseMinutes: 30,
  /** Lo menos que se pide de anticipación: pedido solo de barra (bebidas, pan, merch). */
  leadMinutes: 10,
  /** Lo menos si lleva sandwich (o algo de cocina). */
  kitchenLeadMinutes: 20,
  /** Un producto es de cocina si tarda esto o más (los de «Alimentos» tardan 15 si el POS no dice otra cosa). */
  kitchenPrepMinutes: 10,
  /** Piezas de barra que caben en el tiempo base; cada una de más suma `extraMinutesPerUnit`. */
  includedUnits: 3,
  extraMinutesPerUnit: 2,
  /** Cada sandwich después del primero suma estos minutos. */
  extraMinutesPerKitchenUnit: 5,
  /** Un pedido de este total o más pide al menos `bigOrderMinutes` de anticipación. */
  bigOrderCents: 50_000,
  bigOrderMinutes: 30,
  /** Piezas por pedido. Más que esto es un pedido de mayoreo. */
  maxUnits: 10,
  /** Minutos para pagar en Mercado Pago; después se libera el horario. */
  holdMinutes: 15,
  /**
   * Un pedido para más tarde aparece en el POS esto antes de la hora de recoger (el cron corre cada 15 min).
   * Si el pedido pide más anticipación, aparece su anticipación más `publishMarginMinutes` antes.
   */
  publishLeadMinutes: 40,
  publishMarginMinutes: 15,
  /** Pedidos sin pagar a la vez por teléfono o correo. */
  maxPendingPerCustomer: 2,
} as const;

export type PickupStatus =
  | 'pending_payment'
  | 'paid'
  | 'preparing'
  | 'ready'
  | 'completed'
  | 'cancelled'
  | 'expired';

/** Estados que ocupan lugar en su bloque. */
export const PICKUP_HOLDING: readonly PickupStatus[] = ['pending_payment', 'paid', 'preparing', 'ready'];
/** Pagados y todavía sin entregar. */
export const PICKUP_ACTIVE: readonly PickupStatus[] = ['paid', 'preparing', 'ready'];

const pad = (n: number) => String(n).padStart(2, '0');
const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
const fromMin = (n: number) => `${pad(Math.floor(n / 60))}:${pad(n % 60)}`;

/**
 * Minutos de anticipación de un pedido (de ahora, o de la apertura, a la primera hora para recoger):
 * - solo barra: 10 min, con 3 piezas incluidas y 2 min por cada pieza de más;
 * - con sandwich: 20 min, más 5 por cada sandwich después del primero (y las piezas de barra de más, igual);
 * - de $500 o más: al menos 30 min.
 */
export function pickupLeadMinutes(
  lines: readonly { prepMinutes: number; qty: number }[],
  totalCents: number,
): number {
  const r = PICKUP_RULES;
  let kitchen = 0;
  let bar = 0;
  for (const l of lines) {
    if (l.prepMinutes >= r.kitchenPrepMinutes) kitchen += l.qty;
    else bar += l.qty;
  }
  const lead =
    (kitchen ? r.kitchenLeadMinutes : r.leadMinutes) +
    Math.max(0, kitchen - 1) * r.extraMinutesPerKitchenUnit +
    Math.max(0, bar - r.includedUnits) * r.extraMinutesPerUnit;
  return totalCents >= r.bigOrderCents ? Math.max(lead, r.bigOrderMinutes) : lead;
}

export type PickupDayProblem = 'closed' | 'holiday' | 'over';

export interface PickupSlot {
  time: string;
  available: boolean;
}

export interface PickupDay {
  date: string;
  /** Hora de apertura y de cierre de hoy (para los textos); null si hoy no se abre. */
  opens: string | null;
  closes: string | null;
  /** Por qué hoy ya no se puede pedir. */
  problem?: PickupDayProblem;
  /** Con `problem: 'holiday'`, el nombre del feriado. */
  holiday?: string;
  /** Desde el primer bloque al que da tiempo hasta el último de hoy. */
  slots: PickupSlot[];
  /** El primer bloque con lugar («lo antes posible»); null si no queda ninguno. */
  asap: string | null;
}

/** Pedidos que ya ocupan cada bloque de hoy (HH:MM → número). */
export type PickupBookings = Record<string, number>;

/** Ventanas de hoy (puede haber más de una si se cierra a medio día). */
function windowsFor(date: string, settings: Settings): [string, string][] {
  if (settings.closedDates.includes(date) || closedHoliday(date, settings)) return [];
  return (settings.hours[weekdayOf(date)] ?? []).map(([a, b]) => [a, b] as [string, string]);
}

/**
 * Horarios para recoger hoy. El primero es el bloque que queda después de la apertura (o de ahora) más la
 * anticipación del pedido (`pickupLeadMinutes`); el último, media hora antes de cerrar. Un bloque con `ordersPerBlock` pedidos está lleno.
 */
export function pickupDay(
  now: Date,
  settings: Settings,
  leadMinutes: number,
  booked: PickupBookings = {},
): PickupDay {
  const tz = settings.timezone;
  const date = localDate(now, tz);
  const holiday = closedHoliday(date, settings);
  const windows = windowsFor(date, settings);
  const opens = windows.map(([a]) => a).sort()[0] ?? null;
  const closes =
    windows
      .map(([, b]) => b)
      .sort()
      .at(-1) ?? null;
  if (holiday) return { date, opens: null, closes: null, problem: 'holiday', holiday, slots: [], asap: null };
  if (!windows.length) return { date, opens, closes, problem: 'closed', slots: [], asap: null };

  const block = PICKUP_RULES.blockMinutes;
  const slots: PickupSlot[] = [];
  for (const [open, close] of windows) {
    const openAt = zonedToUtc(date, open, tz).getTime();
    const start = Math.max(now.getTime(), openAt) + leadMinutes * 60_000;
    const last = toMin(close) - PICKUP_RULES.lastPickupBeforeCloseMinutes;
    // Primer bloque en o después de `start` (se redondea hacia arriba a múltiplos de 10 desde la medianoche).
    const startMin = toMin(open) + Math.ceil((start - openAt) / 60_000);
    for (let t = Math.ceil(startMin / block) * block; t <= last; t += block) {
      const time = fromMin(t);
      slots.push({ time, available: (booked[time] ?? 0) < PICKUP_RULES.ordersPerBlock });
    }
  }
  const asap = slots.find((s) => s.available)?.time ?? null;
  if (!asap) return { date, opens, closes, problem: 'over', slots, asap };
  return { date, opens, closes, slots, asap };
}

export type PickupSlotProblem = PickupDayProblem | 'invalid_slot' | 'slot_full';

/** Valida la hora elegida (o «lo antes posible»). Regresa la hora final o el problema. */
export function resolvePickupTime(
  choice: string,
  now: Date,
  settings: Settings,
  leadMinutes: number,
  booked: PickupBookings = {},
): { ok: true; time: string } | { ok: false; problem: PickupSlotProblem } {
  const day = pickupDay(now, settings, leadMinutes, booked);
  if (day.problem === 'closed' || day.problem === 'holiday') return { ok: false, problem: day.problem };
  if (choice === 'asap') return day.asap ? { ok: true, time: day.asap } : { ok: false, problem: 'over' };
  const slot = day.slots.find((s) => s.time === choice);
  if (!slot) return { ok: false, problem: day.problem === 'over' ? 'over' : 'invalid_slot' };
  return slot.available ? { ok: true, time: choice } : { ok: false, problem: 'slot_full' };
}

export function pickupSlotMessage(p: PickupSlotProblem, holiday?: string): string {
  switch (p) {
    case 'closed':
      return 'Hoy no abrimos. Puedes ver el menú, pero los pedidos en línea son para el mismo día.';
    case 'holiday':
      return `Hoy cerramos${holiday ? ` por ${holiday}` : ''}. Los pedidos en línea son para el mismo día.`;
    case 'over':
      return 'Por hoy ya no tomamos pedidos en línea. Pídelo en la barra.';
    case 'invalid_slot':
      return 'Esa hora ya no está disponible. Elige otra.';
    case 'slot_full':
      return 'Esa hora se acaba de llenar. Elige otra.';
  }
}

// ---------- Lo que manda el cliente

const id = z.string().min(1).max(64);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'hora HH:MM');

export const PickupLineInputSchema = z.object({
  itemId: id,
  qty: z.number().int().positive().max(PICKUP_RULES.maxUnits),
  /** id del grupo → ids de las opciones elegidas. */
  choices: z.record(id, z.array(id).max(12)).default({}),
});

export const PickupInputSchema = z.object({
  customer: z.object({
    name: z.string().trim().min(2, 'escribe tu nombre').max(60),
    phone: PhoneSchema,
    /** Ahí le llega la liga para seguir su pedido. */
    email: z
      .string()
      .trim()
      .toLowerCase()
      .min(1, 'escribe tu correo: ahí te mandamos la liga de tu pedido')
      .max(254, 'correo demasiado largo')
      .pipe(z.email('correo no válido')),
  }),
  /** `asap` = lo antes posible. */
  time: z.union([z.literal('asap'), hhmm]),
  lines: z.array(PickupLineInputSchema).min(1).max(PICKUP_RULES.maxUnits),
  notes: z.string().trim().max(200).default(''),
  captchaToken: z.string().max(4096).optional(),
});
export type PickupInput = z.infer<typeof PickupInputSchema>;
export type PickupInputRaw = z.input<typeof PickupInputSchema>;
export type PickupLineInput = z.infer<typeof PickupLineInputSchema>;

/** Una línea ya con precio y con lo que pide el POS (se guarda tal cual al crear el pedido). */
export interface PickupLine {
  itemId: string;
  name: string;
  qty: number;
  /** Lo elegido, para mostrar («Avena · Vainilla»). */
  optionsLabel: string;
  unitCents: number;
  lineCents: number;
  prepMinutes: number;
  pos: {
    menuId: string;
    priceId: string;
    taxId: string;
    modifiers: PosModifierRef[];
  };
}

export type PickupCart =
  | { ok: true; lines: PickupLine[]; totalCents: number; units: number; leadMinutes: number }
  | { ok: false; errors: string[] };

function findItem(menu: PublicMenu, itemId: string): PublicItem | null {
  for (const s of menu.sections) for (const it of s.items) if (it.id === itemId) return it;
  return null;
}

/**
 * El precio lo pone el servidor: valida cada línea contra el menú de ahora (con lo agotado) y le pone los precios
 * del POS. Los errores van en español para el cliente.
 */
export function pricePickupCart(
  input: readonly PickupLineInput[],
  menu: PublicMenu,
  catalog: OrderCatalog,
): PickupCart {
  const errors: string[] = [];
  const lines: PickupLine[] = [];
  const units = input.reduce((s, l) => s + l.qty, 0);
  if (units > PICKUP_RULES.maxUnits)
    errors.push(
      `En línea son hasta ${PICKUP_RULES.maxUnits} piezas por pedido. Para más, haz un pedido de mayoreo.`,
    );
  for (const line of input) {
    const item = findItem(menu, line.itemId);
    const ref = catalog.items[line.itemId];
    if (!item || !ref) {
      errors.push(
        item ? `«${item.name}» no se puede pedir en línea por ahora.` : 'Un producto ya no está en el menú.',
      );
      continue;
    }
    if (!item.available) {
      errors.push(`«${item.name}» se acabó por hoy.`);
      continue;
    }
    const known = new Set(item.groups.map((g) => g.id));
    if (Object.keys(line.choices).some((g) => !known.has(g))) {
      errors.push(`Las opciones de «${item.name}» cambiaron. Vuelve a armarlo.`);
      continue;
    }
    let unit = ref.cents;
    const labels: string[] = [];
    const modifiers: PosModifierRef[] = [...ref.fixed];
    let bad = false;
    for (const g of item.groups) {
      const picked = [...new Set(line.choices[g.id] ?? [])];
      if (picked.length < g.min || picked.length > g.max) {
        errors.push(
          picked.length < g.min
            ? `A «${item.name}» le falta elegir ${g.name.toLowerCase()}.`
            : `En «${item.name}» elegiste de más en ${g.name.toLowerCase()}.`,
        );
        bad = true;
        continue;
      }
      for (const cid of picked) {
        const c = g.choices.find((x) => x.id === cid);
        const cref = ref.choices[g.id]?.[cid];
        if (!c || !cref) {
          errors.push(`Una opción de «${item.name}» ya no está disponible.`);
          bad = true;
        } else if (!c.available) {
          errors.push(`«${c.name}» (de ${item.name}) se acabó por hoy.`);
          bad = true;
        } else {
          unit += cref.cents;
          labels.push(c.name);
          modifiers.push({ ...cref, modifierGroupId: g.id, itemId: cid });
        }
      }
    }
    if (bad) continue;
    lines.push({
      itemId: item.id,
      name: item.name,
      qty: line.qty,
      optionsLabel: labels.join(' · '),
      unitCents: unit,
      lineCents: unit * line.qty,
      prepMinutes: ref.prepMinutes,
      pos: { menuId: ref.menuId, priceId: ref.priceId, taxId: ref.taxId, modifiers },
    });
  }
  if (errors.length) return { ok: false, errors: [...new Set(errors)] };
  const totalCents = lines.reduce((s, l) => s + l.lineCents, 0);
  return { ok: true, lines, totalCents, units, leadMinutes: pickupLeadMinutes(lines, totalCents) };
}

/** El carrito de la web: lo mismo que se manda, con lo elegido en la ficha. */
export interface CartLine {
  itemId: string;
  qty: number;
  choices: MenuSelection;
}

/**
 * De vuelta al carrito (el cliente cambia un pedido sin pagar): las opciones salen de los modificadores guardados,
 * solo de los grupos que el producto le muestra al cliente (los internos del POS, como Tolva, no).
 */
export function pickupCartFromLines(lines: readonly PickupLine[], menu: PublicMenu | null): CartLine[] {
  return lines.map((l) => {
    const groups = new Set((menu ? findItem(menu, l.itemId)?.groups : undefined)?.map((g) => g.id) ?? []);
    const choices: MenuSelection = {};
    for (const m of l.pos.modifiers)
      if (groups.has(m.modifierGroupId))
        choices[m.modifierGroupId] = [...(choices[m.modifierGroupId] ?? []), m.itemId];
    return { itemId: l.itemId, qty: l.qty, choices };
  });
}

// ---------- Al POS

export interface PickupPosInput {
  code: string;
  /** UUID v4 del pedido en PoloTab (semilla de los demás ids). */
  polotabId: string;
  customerName: string;
  customerPhone: string;
  notes: string;
  date: string;
  time: string;
  lines: readonly PickupLine[];
  totalCents: number;
  mpPaymentId: string;
}

/**
 * Cuándo aparece en el POS: `publishLeadMinutes` antes de la hora de recoger, o más si el pedido pide más
 * anticipación (ya, si es lo antes posible).
 */
export function pickupPublishAt(
  slot: { date: string; time: string },
  settings: Settings,
  leadMinutes = 0,
): Date {
  const before = Math.max(PICKUP_RULES.publishLeadMinutes, leadMinutes + PICKUP_RULES.publishMarginMinutes);
  return new Date(zonedToUtc(slot.date, slot.time, settings.timezone).getTime() - before * 60_000);
}

const pesos = (cents: number) => cents / 100;

/**
 * El pedido para el POS: «para llevar», con los precios del POS, pagado completo con Mercado Pago (método
 * «other» con el id del pago). Se manda como borrador y luego se publica (igual que mayoreo).
 */
export function buildPickupPosOrder(input: PickupPosInput, timeZone: string): PolotabOrderBody {
  const seed = input.polotabId;
  const notes = [
    `PICK-UP WEB · pagado · ${input.code}`,
    `Recoge hoy a las ${input.time} · Tel. ${input.customerPhone}`,
    input.notes ? `Nota del cliente: ${input.notes}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  return {
    id: seed,
    type: 'takeout',
    status: 'draft',
    customerName: input.customerName,
    customerCount: 1,
    externalOrderReference: input.code,
    notes,
    estimatedPickupAt: zonedToUtc(input.date, input.time, timeZone).toISOString(),
    finishedAt: null,
    metadata: { source: 'cuadrochico-pickup', code: input.code },
    orderItems: input.lines.map((l, i) => ({
      id: derivedUuid(seed, `line:${i}`),
      itemId: l.itemId,
      menuId: l.pos.menuId,
      priceId: l.pos.priceId,
      taxId: l.pos.taxId,
      quantity: l.qty,
      status: 'in_cart',
      note: null,
      orderItemModifiers: l.pos.modifiers.map((m, j) => ({
        id: derivedUuid(seed, `line:${i}:mod:${j}`),
        itemId: m.itemId,
        priceId: m.priceId,
        taxId: m.taxId,
        modifierGroupId: m.modifierGroupId,
        quantity: 1,
      })),
    })),
    discounts: [],
    payments: [
      {
        id: derivedUuid(seed, 'payment'),
        paymentMethod: 'other',
        status: 'completed',
        totalAmount: pesos(input.totalCents),
        tipAmount: 0,
        changeAmount: 0,
        paymentAuthCode: input.mpPaymentId,
      },
    ],
  };
}

/**
 * Nuevo estado según el POS: publicado → en preparación; listo para recoger, o la comanda terminada en el
 * comandero (todos sus productos) → listo; cerrado → entregado.
 */
export function pickupStatusFromPos(
  pos: { status: string; closed: boolean; itemsDone?: boolean },
  current: PickupStatus,
): PickupStatus | null {
  if (!PICKUP_ACTIVE.includes(current)) return null;
  if (pos.closed) return 'completed';
  if (current === 'ready') return null;
  if (pos.status === 'waiting_for_pickup') return 'ready';
  if (pos.itemsDone && (pos.status === 'in_progress' || pos.status === 'completed')) return 'ready';
  if (pos.status === 'in_progress' && current === 'paid') return 'preparing';
  return null;
}

/** Texto del estado para el cliente. */
export function pickupStatusText(status: PickupStatus, time: string): { title: string; detail: string } {
  switch (status) {
    case 'pending_payment':
      return { title: 'Falta el pago', detail: 'Termina de pagar en Mercado Pago para apartar tu hora.' };
    case 'paid':
      return {
        title: 'Pagado',
        detail: `Recibimos tu pedido. La barra empieza a prepararlo antes de las ${time}.`,
      };
    case 'preparing':
      return { title: 'En preparación', detail: `Ya lo estamos preparando. Recógelo a las ${time}.` };
    case 'ready':
      return { title: '¡Listo!', detail: 'Pasa a la barra y di tu nombre o tu código.' };
    case 'completed':
      return { title: 'Entregado', detail: '¡Gracias! Que lo disfrutes.' };
    case 'cancelled':
      return {
        title: 'Cancelado',
        detail: 'Tu pedido se canceló. Si ya habías pagado, Mercado Pago te regresa el dinero.',
      };
    case 'expired':
      return { title: 'Sin pago', detail: 'No se completó el pago a tiempo y se liberó la hora.' };
  }
}

/** Resumen de una línea para correos y avisos: «2 × Latte (Avena · Vainilla) $170». */
export const pickupLineText = (l: Pick<PickupLine, 'qty' | 'name' | 'optionsLabel' | 'lineCents'>) =>
  `${l.qty} × ${l.name}${l.optionsLabel ? ` (${l.optionsLabel})` : ''} ${formatMXN(l.lineCents)}`;
