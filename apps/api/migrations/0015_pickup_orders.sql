-- Menú digital, etapa 2: pedidos en línea para recoger hoy en la barra, pagados completos con Mercado Pago.
-- Dinero en centavos enteros; instantes en ISO UTC; pickup_date / pickup_time en hora local del negocio.

-- Lo que pide el POS para cobrar cada producto del menú digital (OrderCatalog de core): ids de precio e impuesto.
ALTER TABLE pos_menu ADD COLUMN catalog_json TEXT;

CREATE TABLE pickup_orders (
  code TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  -- pending_payment | paid | preparing | ready | completed | cancelled | expired
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- Hasta cuándo se aparta la hora sin pagar.
  expires_at TEXT,
  pickup_date TEXT NOT NULL,
  pickup_time TEXT NOT NULL,
  -- 1 si el cliente eligió «lo antes posible».
  asap INTEGER NOT NULL DEFAULT 0,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  -- Líneas con precio y datos del POS al momento de pedir (PickupLine[] de core).
  lines_json TEXT NOT NULL,
  total_cents INTEGER NOT NULL,
  paid_cents INTEGER NOT NULL DEFAULT 0,
  provider_fee_cents INTEGER,
  mp_checkout_url TEXT,
  mp_payment_id TEXT,
  refunded_at TEXT,
  -- En el POS: UUID del pedido en PoloTab (semilla de los ids de líneas y pago), cuándo se mandó, publicó o anuló.
  polotab_id TEXT NOT NULL UNIQUE,
  pos_sent_at TEXT,
  pos_published_at TEXT,
  pos_closed_at TEXT,
  pos_status TEXT NOT NULL DEFAULT '',
  pos_error TEXT NOT NULL DEFAULT '',
  -- El último error ya avisado al equipo (para no repetirlo cada 15 minutos).
  pos_error_alerted TEXT NOT NULL DEFAULT ''
);

CREATE INDEX pickup_orders_slot ON pickup_orders (pickup_date, pickup_time, status);
CREATE INDEX pickup_orders_status ON pickup_orders (status, expires_at);

CREATE TABLE pickup_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_code TEXT NOT NULL REFERENCES pickup_orders (code),
  at TEXT NOT NULL,
  type TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);

CREATE INDEX pickup_events_order ON pickup_events (order_code, id);
