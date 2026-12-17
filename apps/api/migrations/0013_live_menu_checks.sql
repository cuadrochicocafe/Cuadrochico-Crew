-- Menú digital en vivo: cuándo se revisó PoloTab por última vez porque alguien abrió /menu. Sirve para no
-- preguntar más de una vez cada 30 s (pausas) o 5 min (menú completo), aunque muchos clientes lo tengan abierto.

ALTER TABLE polotab_pauses ADD COLUMN checked_at TEXT;
ALTER TABLE pos_menu ADD COLUMN checked_at TEXT;
