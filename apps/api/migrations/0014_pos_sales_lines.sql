-- Tablero de ventas: lo que se suma de cada venta, ya leído del pedido completo para no abrir el JSON grande en
-- cada consulta. lines_json: [{"i": itemId, "n": nombre, "q": cantidad, "c": centavos|null, "m": [{"i","n","q"}]}].
ALTER TABLE pos_sales ADD COLUMN lines_json TEXT;
-- Forma de pago (cash, card, other…; «mixto» si hubo varias; '' sin pagos).
ALTER TABLE pos_sales ADD COLUMN pay_method TEXT;
-- Nombre por id de todo el menú del POS (también lo que no sale en el menú digital), para nombrar productos.
ALTER TABLE pos_menu ADD COLUMN names_json TEXT;
