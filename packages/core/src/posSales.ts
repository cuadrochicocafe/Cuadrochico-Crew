/*
 * Ventas del POS (PoloTab) para el tablero de números. Aquí, sin red ni D1: leer la lista de pedidos y cada
 * pedido completo, y describir cómo quedó registrado un pago (para ajustar la forma de pago «Online»).
 */

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (x: unknown) => (typeof x === 'string' ? x : '');

/** Estados con los que un pedido ya no cambia (se deja de volver a pedir). */
export const FINAL_POS_STATUSES = ['completed', 'void'] as const;
export const isFinalPosStatus = (s: string) => (FINAL_POS_STATUSES as readonly string[]).includes(s);

export interface PosSaleHead {
  id: string;
  createdAt: string;
  status: string;
  totalCents: number | null;
}

/** Lo básico de un pedido de PoloTab (de la lista o del pedido completo); `null` si no se entiende. */
export function posSaleHead(raw: unknown, fallbackCreatedAt: string): PosSaleHead | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id);
  const status = str(raw.status);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !status) return null;
  const t = Date.parse(str(raw.createdAt));
  const total =
    typeof raw.totalAmount === 'number' && Number.isFinite(raw.totalAmount) ? raw.totalAmount : null;
  return {
    id,
    createdAt: Number.isNaN(t) ? fallbackCreatedAt : new Date(t).toISOString(),
    status,
    totalCents: total === null ? null : Math.round(total * 100),
  };
}

/** Pedidos de `GET /orders/v1/orders` (arreglo directo o dentro de un objeto). */
export function posSaleList(raw: unknown, fallbackCreatedAt: string): PosSaleHead[] {
  const list = Array.isArray(raw)
    ? raw
    : isObj(raw)
      ? (Object.values(raw).find((v): v is unknown[] => Array.isArray(v)) ?? [])
      : [];
  return list.flatMap((o) => posSaleHead(o, fallbackCreatedAt) ?? []);
}

/** Cómo quedó cada pago de un pedido: todos sus campos, menos los que no dicen nada de la forma de pago. */
export function describePosPayments(raw: unknown): string {
  const payments = isObj(raw) && Array.isArray(raw.payments) ? raw.payments : [];
  if (!payments.length) return 'sin pagos';
  return payments
    .map((p, i) => {
      if (!isObj(p)) return `pago ${i + 1}: ?`;
      const fields = Object.entries(p)
        .filter(([k, v]) => v !== null && v !== '' && !/^(id|orderId|createdAt|updatedAt|deletedAt)$/.test(k))
        .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
      return `pago ${i + 1}: ${fields.join(' · ')}`;
    })
    .join('\n');
}

// ---------- Líneas y pago de una venta, para el tablero (lo que la API no garantiza se lee con tolerancia)

export interface PosSaleLine {
  itemId: string;
  /** Nombre si el pedido lo trae; si no, se busca después con el menú. */
  name: string;
  qty: number;
  /** Importe de la línea si el pedido lo trae (centavos). */
  cents: number | null;
  /** Opciones elegidas (leche, jarabe…): id y nombre si viene. */
  mods: { itemId: string; name: string; qty: number }[];
}

const numOr = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
const DEAD_LINE = /^(void|voided|cancel+ed|deleted|refunded)$/i;

/** Productos de un pedido completo de PoloTab (`orderItems`), sin las líneas anuladas. */
export function posSaleLines(raw: unknown): PosSaleLine[] {
  if (!isObj(raw)) return [];
  const list = Array.isArray(raw.orderItems) ? raw.orderItems : Array.isArray(raw.items) ? raw.items : [];
  const out: PosSaleLine[] = [];
  for (const l of list) {
    if (!isObj(l) || l.deletedAt || DEAD_LINE.test(str(l.status))) continue;
    const item = isObj(l.item) ? l.item : {};
    const itemId = str(l.itemId) || str(item.id);
    if (!itemId) continue;
    const qty = Math.max(1, numOr(l.quantity, 1));
    const amount = [l.totalAmount, l.subtotalAmount, l.amount, l.total].find(
      (x): x is number => typeof x === 'number' && Number.isFinite(x),
    );
    const modsRaw = Array.isArray(l.orderItemModifiers) ? l.orderItemModifiers : [];
    const mods = modsRaw.flatMap((m) => {
      if (!isObj(m) || m.deletedAt) return [];
      const mi = isObj(m.modifierItem) ? m.modifierItem : {};
      const id = str(m.modifierItemId) || str(m.itemId) || str(mi.id);
      return id
        ? [{ itemId: id, name: str(m.name) || str(mi.name), qty: Math.max(1, numOr(m.quantity, 1)) }]
        : [];
    });
    out.push({
      itemId,
      name: str(l.name) || str(l.itemName) || str(item.name),
      qty,
      cents: amount === undefined ? null : Math.round(amount * 100),
      mods,
    });
  }
  return out;
}

/** Forma de pago de la venta: la del pago (si hay varias distintas, «mixto»); '' si no tiene pagos. */
export function posSalePayMethod(raw: unknown): string {
  const payments = isObj(raw) && Array.isArray(raw.payments) ? raw.payments : [];
  const methods = new Set(
    payments.flatMap((p) => (isObj(p) && !p.deletedAt && str(p.paymentMethod) ? [str(p.paymentMethod)] : [])),
  );
  return methods.size === 0 ? '' : methods.size === 1 ? ([...methods][0] ?? '') : 'mixto';
}
