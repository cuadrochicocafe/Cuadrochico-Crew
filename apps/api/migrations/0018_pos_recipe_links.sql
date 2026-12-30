-- Números, etapa 2: qué receta de la app del equipo corresponde a cada producto u opción del POS, cuando el
-- nombre no basta para ligarlos solos. recipe_key = '' quiere decir «no lleva receta» (merch, bolsa de grano…).
CREATE TABLE pos_recipe_links (
  item_id TEXT NOT NULL,
  -- 'item' (producto) o 'mod' (opción, como un shot extra o leche de avena).
  kind TEXT NOT NULL,
  recipe_key TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (item_id, kind)
);
