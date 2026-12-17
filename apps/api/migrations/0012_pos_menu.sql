-- Menú digital para clientes: el menú del canal POS de PoloTab ya armado (PublicMenu de core, sin
-- disponibilidad: las pausas se aplican al servirlo). Una sola fila; se reescribe con cada lectura de precios.

CREATE TABLE pos_menu (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  menu_json TEXT NOT NULL,
  saved_at TEXT NOT NULL
);
