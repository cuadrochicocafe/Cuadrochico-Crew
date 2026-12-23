/**
 * Contrato HTTP entre `apps/web` y `apps/api`. Cualquier cambio aquí es un cambio de API:
 * actualiza ambos lados en el mismo commit.
 */
import type { CancelProblem } from './cancellation';
import type { MarginReport } from './margins';
import type { CartLine, PickupDay, PickupInputRaw, PickupSlotProblem, PickupStatus } from './pickup';
import type { Quote } from './pricing';
import type { ProofProblem } from './proof';
import type { PublicMenu } from './publicMenu';
import type { DayAvailability, SlotProblem } from './schedule';
import type { Menu, OrderInputRaw, PaymentMethod, PaymentPlan, Settings } from './schema';

export type OrderStatus =
  /** Creado, esperando el pago. Aparta su lugar hasta `expiresAt`. */
  | 'pending_payment'
  /** Pago recibido (anticipo o total, según `paymentPlan`): entra a producción. */
  | 'confirmed'
  /** Preparado, listo para entregar. */
  | 'ready'
  /** Entregado y liquidado. */
  | 'completed'
  | 'cancelled'
  /** No se pagó a tiempo; liberó su capacidad. */
  | 'expired';

/** Estados que ocupan capacidad de producción. */
export const ACTIVE_STATUSES: readonly OrderStatus[] = ['pending_payment', 'confirmed', 'ready'];

/** Configuración visible para el cliente: sin datos bancarios (se dan solo al crear un pedido). */
export type PublicSettings = Omit<Settings, 'payments'> & {
  payments: { transfer: { enabled: boolean; proofLeadHours: number }; mercadopago: { enabled: boolean } };
};

export function toPublicSettings(s: Settings): PublicSettings {
  return {
    ...s,
    payments: {
      transfer: { enabled: s.payments.transfer.enabled, proofLeadHours: s.payments.transfer.proofLeadHours },
      mercadopago: { enabled: s.payments.mercadopago.enabled },
    },
  };
}

// GET /api/catalog
/** `GET /api/admin/ventas?days=7|28|90`: tablero de ventas del POS (solo ventas completadas). */
export interface SalesDashboard {
  /** Días locales incluidos (de `from` a `to`, ambos incluidos). */
  from: string;
  to: string;
  days: number;
  totals: { cents: number; tickets: number };
  /** El mismo número de días justo antes, para comparar. */
  prev: { cents: number; tickets: number };
  byDay: { date: string; cents: number; tickets: number }[];
  /** Tickets por día de la semana (0 = lunes) y hora local (0–23). */
  heat: number[][];
  top: { name: string; qty: number; cents: number | null }[];
  mods: { name: string; qty: number }[];
  pay: { method: string; cents: number; tickets: number }[];
  /** Tickets del periodo con productos leídos (los demás cuentan en totales pero no en productos). */
  withLines: number;
  /** Primer día con ventas guardadas. */
  firstDay: string | null;
  /** Ya se cargaron las ventas anteriores del POS (si no, se siguen cargando poco a poco). */
  historyDone: boolean;
}

/** `GET /api/admin/margen?days=7|28|90`: margen de lo vendido con el costo de las recetas de la app del equipo. */
export interface MarginDashboard extends MarginReport {
  from: string;
  to: string;
  days: number;
  /** Recetas que se pueden ligar a un producto u opción, con su costo por pieza (centavos) e ingredientes sin precio. */
  recipes: { key: string; name: string; cents: number; ingredientsCents: number; missing: string[] }[];
}

/** `PUT /api/admin/margen/liga`: liga un producto u opción del POS a una receta. `recipeKey` `''` = «no lleva
 * receta»; `null` quita la liga hecha a mano (vuelve a ligarse sola por nombre). */
export interface MarginLinkRequest {
  itemId: string;
  kind: 'item' | 'mod';
  recipeKey: string | null;
}

/** `GET /api/menu`: el menú digital para clientes; `menu` es null si todavía no se ha leído de PoloTab. */
export interface PublicMenuResponse {
  menu: PublicMenu | null;
  /** Se puede pedir en línea para recoger hoy (interruptor PICKUP_ORDERS, Mercado Pago y PoloTab listos). */
  pickup?: boolean;
}

// ---------- Pick-up: pedir y pagar en línea para recoger hoy (menú digital, etapa 2)

// GET /api/pickup/horarios?prep=N — los horarios de hoy para un carrito que tarda N minutos.
export interface PickupSlotsResponse {
  enabled: boolean;
  day: PickupDay | null;
  /** Si hoy ya no se puede pedir, por qué (en español). */
  message: string | null;
}

// POST /api/pickup (cuerpo: PickupInputRaw). 201 con la liga de pago; el cliente va a Mercado Pago.
export type CreatePickupRequest = PickupInputRaw;
export interface CreatePickupResponse {
  code: string;
  /** Token secreto para ver el pedido: /pickup/:code?t=token */
  accessToken: string;
  checkoutUrl: string;
}

export interface PublicPickupOrder {
  code: string;
  status: PickupStatus;
  statusTitle: string;
  statusDetail: string;
  createdAt: string;
  /** Hora para recoger hoy (HH:MM) y fecha (YYYY-MM-DD). */
  date: string;
  time: string;
  customerName: string;
  lines: { name: string; qty: number; optionsLabel: string; lineCents: number }[];
  totalCents: number;
  /** Mientras falta el pago: la liga de Mercado Pago y hasta cuándo se aparta la hora. */
  checkoutUrl: string | null;
  expiresAt: string | null;
  pickupAddress: string;
}

// GET /api/pickup/:code?t=token
export interface PickupOrderResponse {
  order: PublicPickupOrder;
}

// POST /api/pickup/:code/borrar?t=token — el cliente borra (o va a cambiar) un pedido sin pagar.
export interface DeletePickupResponse {
  order: PublicPickupOrder;
  /** Lo que tenía, para volverlo a poner en el carrito. */
  cart: CartLine[];
}

export interface AdminPickupOrder extends PublicPickupOrder {
  customerPhone: string;
  customerEmail: string;
  notes: string;
  mpPaymentId: string | null;
  /** Lo que pasó con el POS: vacío si va bien. */
  posError: string;
  /** En el POS: «waiting» (aún no), «published», «closed» (anulado). Null sin pagar. */
  posStage: 'waiting' | 'published' | 'closed' | null;
  events: { at: string; type: string; detail: string }[];
}

// GET /api/admin/pickup?date=YYYY-MM-DD (hoy si falta)
export interface AdminPickupOrdersResponse {
  orders: AdminPickupOrder[];
}
// POST /api/admin/pickup/:code/cancel — solo gerentes: cancela, devuelve el pago en Mercado Pago y lo anula
// en el POS. Responde { order: AdminPickupOrder }.

export interface CatalogResponse {
  menu: Menu;
  settings: PublicSettings;
}

// GET /api/availability?from=YYYY-MM-DD&days=14&drinks=12
export interface AvailabilityResponse {
  days: DayAvailability[];
}

// POST /api/orders  (cuerpo: OrderInputRaw)
export type CreateOrderRequest = OrderInputRaw;

/** `amountCents` siempre es lo que se cobra ahora: `chargeFor(quote, paymentPlan).dueNowCents`. */
export type PaymentInstructions =
  | {
      method: 'transfer';
      amountCents: number;
      bank: string;
      beneficiary: string;
      clabe: string;
      /** Concepto que el cliente debe poner en la transferencia (el código del pedido). */
      reference: string;
    }
  | { method: 'mercadopago'; amountCents: number; checkoutUrl: string };

export interface PublicOrder {
  code: string;
  status: OrderStatus;
  createdAt: string;
  /** Hasta cuándo se aparta el lugar si no se paga; null si ya no aplica. */
  expiresAt: string | null;
  slot: { date: string; time: string };
  fulfillment: { type: 'pickup' } | { type: 'delivery'; address: string; references: string };
  customerName: string;
  paymentMethod: PaymentMethod;
  paymentPlan: PaymentPlan;
  quote: Quote;
  paidCents: number;
  notes: string;
  /** Solo transferencias: el comprobante que subió el cliente (null si aún no) y hasta cuándo puede mandarlo. */
  proof: {
    uploadedAt: string | null;
    /** Límite para que llegue el comprobante (ISO UTC): el menor entre el apartado y `proofLeadHours` antes de la entrega. */
    deadline: string;
  } | null;
  /** Calculado por el servidor con `cancelProblem()` al responder. El texto de la política sale de `cancellationPolicyText()`. */
  cancellation: {
    /** `false` si se creó con menos de `cancellationHours` de anticipación: no se cancela ni se reembolsa. */
    refundable: boolean;
    /** Hasta cuándo se puede cancelar (ISO UTC); null si no es reembolsable. */
    deadline: string | null;
    canCancelNow: boolean;
  };
}

export interface CreateOrderResponse {
  order: PublicOrder;
  /** Token secreto para consultar el pedido sin cuenta: /pedido/:code?t=token */
  accessToken: string;
  payment: PaymentInstructions;
}

// GET /api/orders/:code?t=token
export interface OrderResponse {
  order: PublicOrder;
  payment: PaymentInstructions | null;
}

// POST /api/orders/:code/comprobante?t=token — cuerpo: el archivo (image/jpeg|png|webp o application/pdf,
// hasta PROOF_MAX_BYTES). Responde OrderResponse. El pedido sigue en `pending_payment` hasta que el equipo lo
// revise, pero ya no vence. 409 { error: 'proof' } si no se puede (plazo, estado, tipo o tamaño).
// GET /api/admin/orders/:code/comprobante — el archivo, para el equipo.

// POST /api/orders/:code/cancel?t=token — el cliente cancela en plazo. Responde OrderResponse.
// El servidor pasa el pedido a `cancelled`, avisa al equipo por Telegram y reembolsa Mercado Pago solo (transferencia, a mano).

// Errores: todos los endpoints responden { error } con estos códigos.
export type ApiError =
  | { error: 'validation'; issues: { path: string; message: string }[] }
  | { error: 'quote'; messages: string[] }
  | { error: 'slot'; problem: SlotProblem; message: string }
  | { error: 'pickup_slot'; problem: PickupSlotProblem; message: string }
  | { error: 'captcha'; message: string }
  | { error: 'too_many_pending'; message: string }
  | { error: 'not_cancellable'; problem: CancelProblem; message: string }
  | { error: 'proof'; problem: ProofProblem; message: string }
  | { error: 'not_found' }
  | { error: 'unauthorized' }
  | { error: 'forbidden'; message: string }
  | { error: 'locked'; message: string }
  | { error: 'payment_provider'; message: string }
  | { error: 'internal'; message: string };

// ---------- Equipo: login con PIN personal

/** Gerente: todo. Barista: ver pedidos y producción, y marcar listo o entregado. */
export type StaffRole = 'manager' | 'barista';

// GET /api/staff — nombres para el login (sin PINs).
export interface StaffListResponse {
  staff: { name: string; role: StaffRole }[];
}

// POST /api/staff/login — 401 si el PIN no coincide; 429 { error: 'locked' } tras 5 intentos fallidos.
export interface StaffLoginRequest {
  name: string;
  pin: string;
}
export interface StaffLoginResponse {
  /** Va como `Authorization: Bearer <token>` en /api/admin/*. */
  token: string;
  name: string;
  role: StaffRole;
  expiresAt: string;
}

// ---------- Administración (Authorization: Bearer <token de sesión> o <ADMIN_TOKEN>)
// Un barista recibe 403 { error: 'forbidden' } si intenta algo de gerente.

export interface AdminOrder extends PublicOrder {
  customerPhone: string;
  customerEmail: string;
  updatedAt: string;
  events: { at: string; type: string; detail: string }[];
  /** Comisión real que cobró Mercado Pago (de `fee_details` del pago); 0 en transferencias, null si aún no se sabe. */
  providerFeeCents: number | null;
  /** Monto a devolver a mano si se canceló a tiempo (`refundFor()`); null si no aplica. */
  refundCents: number | null;
  /** El pedido en el POS de PoloTab; null si nunca se mandó (sin pagar o con los pedidos al POS apagados). */
  pos: AdminPosState | null;
}

export interface AdminPosState {
  /**
   * `waiting`: aún no entra (lo reintenta el cron). `draft`: borrador, la barra todavía no lo ve.
   * `published`: en la vista de entregas del POS. `closed`: se borró o anuló en el POS al cancelar.
   */
  stage: 'waiting' | 'draft' | 'published' | 'closed';
  /** El último error de PoloTab con este pedido; vacío si no hay. */
  error: string;
  /** Cuándo se publica solo (ISO), mientras es borrador. */
  publishAt: string | null;
}

// POST /api/admin/orders/:code/pos — solo gerentes: publica el borrador en el POS sin esperar a la mañana de la
// entrega. Responde el pedido con su `pos` al día; 409 { error: 'locked' } si no se puede publicar.

// GET /api/admin/orders?from=YYYY-MM-DD&to=YYYY-MM-DD&status=confirmed
export interface AdminOrdersResponse {
  orders: AdminOrder[];
}

// PATCH /api/admin/orders/:code
export interface AdminUpdateOrderRequest {
  status?: OrderStatus;
  /** Monto total recibido hasta ahora (p. ej. al confirmar una transferencia). */
  paidCents?: number;
  note?: string;
}

// ---------- Estado de la configuración (solo gerentes). Dice qué está listo, nunca el valor de un secreto.

export type ConfigStatus = 'ok' | 'warn' | 'off';
export interface ConfigCheck {
  key: string;
  label: string;
  status: ConfigStatus;
  /** Qué falta o qué pasó la última vez, en español. */
  detail: string;
}

// GET /api/admin/estado
export interface AdminConfigResponse {
  checks: ConfigCheck[];
}

// POST /api/admin/estado/prueba — manda un mensaje de prueba. Responde { ok, detail }.
export type AdminTestRequest =
  | { channel: 'telegram'; samples?: boolean }
  | { channel: 'polotab' }
  | { channel: 'menu' }
  | { channel: 'numeros' }
  | { channel: 'email'; to: string };
export interface AdminTestResponse {
  ok: boolean;
  detail: string;
}
