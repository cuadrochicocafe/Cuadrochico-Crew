# Tienda en línea (grano, jarabes y más) · plan

Estado: **idea / plan** (dic. 2026). **Prioridad baja:** va después del menú digital, el tablero de números y la
tarjeta de lealtad. Nada construido.

## 1. En corto

Un sitio de Cuadrochico para clientes, con dominio propio, donde se pueda **comprar grano, jarabes y otros
productos** (y después merch o suscripción de café) con envío a domicilio o para recoger en la sucursal. Sería la
cara pública de todo: menú digital, pick-up, tarjeta de lealtad, mayoreo y tienda en un solo lugar.

## 2. Qué falta antes (no es código)

- **Empaque** del grano (bolsa con válvula, etiqueta, fecha de tueste) y de los jarabes (botella, etiqueta,
  caducidad). Sin esto no hay producto que vender.
- **Precios y márgenes** por presentación (250 g, 1 kg; jarabe 250 ml…), con el costo de envío pensado.
- **Inventario**: cuánto se puede vender por semana sin quitarle a la barra.
- **Envíos**: paquetería o plataforma de guías (Envia, Skydropx u otra) y zonas: solo Monterrey al principio o
  todo México. **[DECIDIR]**
- **Facturación** (CFDI) si la piden.
- Etiquetado de alimentos (NOM-051) para los jarabes. **[VERIFICAR]**

## 3. Cómo construirla

| Opción | Pros | Contras |
|---|---|---|
| **Propia**, sobre lo que ya tenemos (servidor, Mercado Pago, correos tipo ecommerce, admin, pedidos a PoloTab) | Sin mensualidad; mismo diseño y datos que el menú, mayoreo y lealtad; los pedidos entran al POS. | Más trabajo de nuestro lado (catálogo, envíos, inventario). |
| **Shopify** u otra plataforma | Rápido; temas, envíos y reseñas ya hechos. | Mensualidad + comisiones; catálogo e inventario separados del POS; otra cuenta que mantener. |

Propuesta: **propia**, porque la mayoría de las piezas ya existen (la tienda de mayoreo ya cobra con Mercado Pago,
manda correos de recibo y seguimiento, y crea el pedido en PoloTab). Se revisa otra vez cuando llegue su turno.

## 4. Dominio (esto sí conviene pronto)

- **Hecho (dic. 2026):** `cuadrochicocafe.com`, con la app de pedidos en `pedidos.cuadrochicocafe.com`. Los QR
  impresos deben usar esa dirección. Antes: el menú digital, las tarjetas de lealtad y los correos no deberían depender de la dirección de
  `workers.dev`. Si se imprimen QR con la dirección actual y luego se cambia, hay que reimprimir.
- Con el dominio: `cuadrochico.com/menu`, `/lealtad`, `/mayoreo` y, después, `/tienda`. Correo con el dominio
  (`hola@…`) es opcional.
- **[DECIDIR]** nombre y terminación. Se conecta a Cloudflare (DNS gratis) y la app sigue igual.

## 5. Gastos fijos que agrega

- Dominio: cuota anual chica.
- Plataforma de guías: por envío, sin mensualidad en la mayoría.
- Si fuera Shopify: mensualidad + comisión.
- Servidor: el mismo de hoy (Cloudflare); en el plan gratuito mientras alcance.

## 6. Etapas (cuando toque)

| Etapa | Qué |
|---|---|
| 0 · Producto | Empaque, precios, inventario, envíos decididos. Dominio (puede ser ya). |
| 1 · Tienda | Catálogo con fotos, carrito, Mercado Pago, envío o recoger, correos, pedido al POS, admin. |
| 2 · Más | Suscripción de café (cada 2 o 4 semanas), reseñas, combos, puntos de la tarjeta de lealtad. |
