-- Tarjeta de lealtad (Motive) en la página de enlaces, al final. Si un gerente ya la agregó en el admin, no se repite.
INSERT INTO links (id, label, note, url, position, visible, updated_at)
SELECT 'tarjeta-de-lealtad', 'Tarjeta de lealtad', 'Regístrate y suma visitas', 'https://cuadrochico.motivecard.com/registro?registration_token=8194b579-907e-48b9-bd1b-7c9cb772ba78', COALESCE(MAX(position), 0) + 1, 1, '2026-12-18T00:00:00Z'
FROM links
WHERE NOT EXISTS (SELECT 1 FROM links WHERE url LIKE '%motivecard.com%' OR id = 'tarjeta-de-lealtad');
