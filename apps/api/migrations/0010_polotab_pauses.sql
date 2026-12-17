-- Productos, opciones (leches, jarabes, grano) y tamaños pausados en PoloTab. Una sola fila: lo último que se
-- avisó al chat de gerentes, para avisar solo lo que cambió.

CREATE TABLE polotab_pauses (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  -- PauseSnapshot de core: lo pausado (con nombre y desde cuándo) y los productos del menú para agrupar.
  snapshot_json TEXT,
  -- Cuándo se guardó (sirve también para que dos revisiones a la vez no avisen dos veces).
  saved_at TEXT,
  -- Último webhook de pausas: se espera a que dejen de llegar para mandar un solo aviso.
  dirty_at TEXT
);
