-- Página de enlaces (cuadrochicocafe.com): la arma un gerente en el admin; cada clic pasa por /ir/ID.
CREATE TABLE links (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL,
  position INTEGER NOT NULL,
  visible INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

-- Clics por día (hora de Monterrey). Se quedan aunque se borre el enlace.
CREATE TABLE link_clicks (
  link_id TEXT NOT NULL,
  day TEXT NOT NULL,
  clicks INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (link_id, day)
);

-- Los de hoy. La liga de TikTok hay que confirmarla y la tarjeta de lealtad se agrega en el admin.
INSERT INTO links (id, label, note, url, position, visible, updated_at) VALUES
  ('menu', 'Menú y pedidos para recoger', 'Pide en línea, paga y recoge hoy en la barra', 'https://pedidos.cuadrochicocafe.com/menu', 1, 1, '2026-12-18T00:00:00Z'),
  ('mayoreo', 'Pedidos de mayoreo', 'Bebidas frías para posadas, oficinas y eventos', 'https://pedidos.cuadrochicocafe.com/', 2, 1, '2026-12-18T00:00:00Z'),
  ('como-llegar', 'Cómo llegar', 'Av. Fundadores 5296, Torre Elysium', 'https://www.google.com/maps/search/?api=1&query=Cuadrochico%20Caf%C3%A9%2C%20Av.%20Fundadores%205296%2C%20Torre%20Elysium%2C%20Monterrey%2C%20N.L.', 3, 1, '2026-12-18T00:00:00Z'),
  ('instagram', 'Instagram', '@cuadrochicocafe', 'https://www.instagram.com/cuadrochicocafe/', 4, 1, '2026-12-18T00:00:00Z'),
  ('tiktok', 'TikTok', '@cuadrochicocafe', 'https://www.tiktok.com/@cuadrochicocafe', 5, 1, '2026-12-18T00:00:00Z');
