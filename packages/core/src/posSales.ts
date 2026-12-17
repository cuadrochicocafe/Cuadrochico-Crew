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
