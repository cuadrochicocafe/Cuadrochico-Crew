-- Carga del histórico de ventas del POS (hacia atrás, por partes, con su propio cron). Una sola fila.
CREATE TABLE pos_history (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  -- Cuándo terminó (llegó al principio o al límite de días); NULL mientras sigue.
  done_at TEXT,
  checked_at TEXT,
  -- Ventas guardadas por la carga.
  saved INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT ''
);
