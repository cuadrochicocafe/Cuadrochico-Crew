-- Ventas del POS (PoloTab), para el tablero de números. Se guarda el pedido completo tal como lo da la API
-- (líneas, modificadores y pagos); los cálculos se hacen después, en core.

CREATE TABLE pos_sales (
  id TEXT PRIMARY KEY,
  -- createdAt del POS (ISO UTC).
  created_at TEXT NOT NULL,
  status TEXT NOT NULL,
  total_cents INTEGER,
  data_json TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
CREATE INDEX pos_sales_created ON pos_sales (created_at);
