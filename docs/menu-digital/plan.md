# Menú digital y pedidos para recoger · plan

Estado: **etapa 2 prendida, en pruebas con el equipo** (dic. 2026). La etapa 1 (ver el menú) está publicada; pedir y pagar (etapa 2) está prendido con `PICKUP_ORDERS = "on"` mientras se hacen los 20 pedidos de prueba.

## 1. En corto

Un menú en línea de Cuadrochico que muestra **lo mismo que el POS, en vivo**: si en PoloTab se apaga o se pausa
algo, en el menú se apaga solo. Desde ahí el cliente puede **pedir para recoger hoy**, a la hora que diga, y
**pagar con Mercado Pago**. El pedido entra al POS como cualquier otro y los baristas lo preparan para esa hora.

- Para quién: gente que sale de la oficina y quiere su bebida o sándwich **listo al llegar**.
- No es Rappi: sin comisión de la plataforma (solo la de Mercado Pago) y con **bebidas calientes**.
- No es mayoreo: pedidos chicos, el mismo día, sin anticipo ni transferencia.
- Reusa casi todo lo que ya existe: servidor, Mercado Pago, pedidos a PoloTab, pausas del POS, correos y Telegram.

## 2. Decisiones propuestas (el dueño confirma)

| Tema | Propuesta | Por qué |
|---|---|---|
| Días | **Solo hoy**. Después se puede abrir a 1–2 días más. | Es lo que pide el cliente; menos cancelaciones. |
| Pago | **Solo Mercado Pago** (tarjeta, saldo MP). Pago completo al pedir. | No hay tiempo de validar transferencias. Pagado = no hay pedidos fantasma. |
| Hora | El cliente elige **«lo antes posible»** o una hora en bloques de 10 min. | Lo antes posible = ahora + el tiempo del producto más tardado del pedido. |
| Tiempos | **Tiempo de preparación por producto** (bebida 5 min, sándwich 15 min…), editable. | Los sándwiches tardan; la hora mínima sale sola. |
| Cupo | **3 pedidos por bloque de 10 min** (decidido); los bloques llenos no se ofrecen. | Que la web no ahogue a la barra en hora pico. |
| Horario | Abre a la hora de apertura; **último pedido 30 min antes de cerrar**. Cerrado en feriados (ya existe la regla). | Mismo calendario que mayoreo. |
| Forma de pago en PoloTab | Dar de alta **«Mercado Pago»** como forma de pago en Backoffice y usarla en pick-up **y en mayoreo**. | Que en los reportes salga con su nombre. Hoy mayoreo lo manda como «otro» con el id de MP porque la API trae una lista fija de formas de pago: **[VERIFICAR]** si acepta una dada de alta en Backoffice; si no, se queda como «otro». |
| Canal en PoloTab | **Empezar sin canal nuevo:** el menú del POS, como mayoreo; los pedidos web llevan la nota «PICK-UP WEB». Crear el canal **«Pick-up web»** solo si hace falta. | La forma de pago no distingue web de barra (en barra también pagan con QR de MP). El canal sirve si se quiere apagar algo solo en la web (p. ej. sándwiches en hora pico) o ver esas ventas separadas en los reportes de PoloTab. |
| Qué se puede pedir | Lo que esté **visible en ese canal y sin pausa**. Con sus tamaños y modificadores (leche, jarabe, grano, frío/caliente). | Exactamente el POS. |
| Cancelaciones | El cliente no cancela solo. Si se acaba algo después de pagar, el admin cancela con **reembolso automático** de MP. | Ya existe en mayoreo. |
| Propina | **Sin propina por ahora** (decidido). | Más simple; se puede agregar después. |
| Datos del cliente | Nombre, celular (para avisarle) y correo (recibo). Sin cuenta ni contraseña. | Rápido; el nombre va en el pedido del POS. |

## 3. Experiencia del cliente

1. Entra por la liga de Instagram, Google Maps o el **QR** en la barra y en los vasos.
2. **Menú:** categorías (Café caliente, Cold brew, Lattes de temporada, Sándwiches, Pan…). Cada producto con
   foto, precio, descripción corta, «¿qué lleva?», tamaños y etiquetas (caliente/frío, con cafeína, vegano,
   sin lácteos con leche vegetal…). Lo pausado sale en gris: «Se acabó por hoy».
3. **Personalizar:** tamaño y opciones obligatorias del POS (frío/caliente, grano), leche y jarabes con precio.
4. **Carrito → hora → datos → pagar** con Mercado Pago. Se ve la hora más temprana posible y por qué.
5. **Página del pedido** con estado en vivo: *Pagado → En preparación → ¡Listo para recoger!* (el «listo» sale
   cuando la barra lo marca en el POS; ya leemos esos estados del POS para mayoreo). Correo de recibo y,
   después, aviso por WhatsApp o SMS de «listo» **[DECIDIR]**.
6. Al llegar: dice su nombre o enseña el código del pedido.

Diseño: celular primero, carga rápida con señal débil, fotos en WebP, sin pedir descargar nada. Mismo estilo
de la tienda de mayoreo para que se sienta una sola marca.

## 4. Cómo se mantiene «en vivo»

- El servidor lee el **menú del canal** y la **lista de pausas** de PoloTab y los guarda (como ya hace con precios
  y pausas). Se actualiza **por webhook** (segundos) y cada 15 min de respaldo.
- La página vuelve a preguntar cada ~30 s mientras está abierta, y **antes de pagar** se revisa otra vez que
  todo siga disponible y al mismo precio (regla de la guía de PoloTab).
- Si algo se pausa entre el pago y la preparación: el pedido llega a Telegram como «⚠️ revisar» para que el
  barista le hable al cliente (cambiar o reembolsar).

## 5. Del pago al POS

Igual que mayoreo, pero inmediato:

1. Pago aprobado (webhook de Mercado Pago) → se crea el pedido en PoloTab **ya publicado**, con
   `estimatedPickupAt` = hora elegida, nombre del cliente, nota «PICK-UP WEB · pagado» y el pago registrado
   con la forma de pago «Mercado Pago» (o «otro» con el id de MP, como hoy en mayoreo).
2. Si el pedido es para más tarde, se manda al POS **X minutos antes** (tiempo de preparación + margen) para
   que no aparezca en la pantalla de la barra horas antes. **[VERIFICAR]** si el POS ya respeta la hora.
3. Webhooks del POS → estados en la página del cliente (en preparación, listo, entregado).
4. Telegram: **no** se avisa cada pedido (sería ruido); solo problemas (no entró al POS, algo pausado,
   reembolso) y un total en el resumen de la mañana.

## 6. Contenido que necesitamos (sesión de fotos de mañana)

- **Una foto por producto del menú** (no por variante), mismo fondo y luz, vista de 3/4, el vaso con el logo
  al frente. Formato **vertical 4:5** y una versión **cuadrada 1:1**; al menos 2000 px del lado corto.
  Sin texto encima (lo pone la página).
- Fotos de **categoría** o ambiente (barra, sándwich partido, vaso en mano) para portadas, en horizontal 16:9.
- Sirven también para mayoreo: las 8 bebidas de mayoreo son parte del menú.
- **Hecho (1.19.0):** 22 fotos ya están en los dos menús, enlazadas por nombre en `packages/core/src/photos.ts`.
  Faltan: Corn Bliss Latte, Nevado de Guayaba, Dark Unicorn, Chai, Flatcha, Limonada, sándwiches y pan.
- Por producto, un texto: **descripción de 1–2 líneas**, ingredientes principales y alérgenos (nueces en
  leche de almendra, gluten en pan, lácteos). Se puede llenar en una pestaña nueva del Sheet del catálogo
  («Menú digital»: producto del POS | descripción | etiquetas | tiempo de preparación | foto).

## 7. Etapas

| Etapa | Qué | Listo cuando |
|---|---|---|
| 0 · Preparar | «Mercado Pago» como forma de pago en PoloTab (y probar si la API la usa), pestaña «Menú digital», fotos, tiempos y cupos; decidir lo marcado [DECIDIR]. | Todo el menú tiene foto, texto y tiempo. |
| 1 · Menú en vivo | Solo ver el menú (sin pedir), en vivo con PoloTab. Se puede publicar ya con QR. | Apagar algo en PoloTab lo apaga en el menú en segundos. |
| 2 · Pedir y pagar | Carrito, hora, Mercado Pago, pedido al POS, página de estado, correo. Prueba con el equipo. | 20 pedidos de prueba cuadran al centavo con el POS. |
| 3 · Lanzar | Liga en Instagram y Google, QR en tienda, aviso «listo» al cliente, total en el resumen diario. | Primera semana sin pedidos perdidos. |
| 4 · Después | Pedir para otro día, favoritos/«lo de siempre», promociones por hora (ver dashboard), lealtad. | — |

### 7.1 Avance

- **1.10.0 · etapa 1 lista para revisar:** `/menu` muestra el menú del canal POS con precios, opciones y lo
  pausado. Falta: revisar con el menú real que las secciones y los nombres salgan bien (los menús del canal son
  las secciones; los productos sin precio se ocultan), fotos y descripciones (pestaña «Menú digital») y el QR.
- **1.14.0 · etapa 2 construida (apagada):** carrito en `/menu`, hora («lo antes posible» o bloques de 10 min, 3
  pedidos por bloque, último bloque 30 min antes de cerrar, solo hoy), datos del cliente, pago completo con
  Mercado Pago, pedido al POS (publicado ya si es lo antes posible; 40 min antes si es para más tarde), página
  del pedido en vivo (`/pickup/CÓDIGO`), correos de «pagado» y «listo», y en `/admin` la sección «Pick-up en
  línea de hoy» para cancelar con devolución automática. Detalle en la sección 9.

## 9. Cómo funciona (etapa 2) y cómo se prende

**Reglas** (en `packages/core/src/pickup.ts`, `PICKUP_RULES`):

- Horarios de **hoy** en bloques de 10 min: el primero es ahora (o la apertura) + la anticipación del pedido;
  el último, 30 min antes de cerrar. Feriados y días cerrados: no hay pedidos.
- **Anticipación** (lo menos entre pedir y recoger):

  | Pedido | Anticipación |
  |---|---|
  | Solo barra (bebidas, pan, galletas, merch) | 10 min, con 3 piezas incluidas; +2 min por cada pieza de más |
  | Con sandwich | 20 min; +5 min por cada sandwich después del primero (y +2 por pieza de barra después de 3) |
  | De $500 o más | al menos 30 min |

  Ejemplos: 2 lattes → 10 min; 5 lattes → 14; 1 sandwich y 2 bebidas → 20; 3 sandwiches y 3 bebidas → 30;
  7 bebidas por $500 → 30. Cuenta como sandwich (cocina) lo que tarda 10 min o más: lo de «Alimentos» (15 min si
  el POS no dice otro «tiempo de preparación»). Hasta 10 piezas por pedido (más es mayoreo).
- **3 pedidos por bloque.** Un pedido sin pagar aparta su lugar 15 min; después se libera.
- Pago completo con Mercado Pago, sin propina, mismos precios que la barra (los del POS).
- Frío o caliente no viene marcado: el cliente lo elige. En el americano la leche sale «Sin leche».

**Del pago al POS:** con el pago aprobado (webhook de Mercado Pago, o al volver el cliente de Mercado Pago) el
pedido pasa a «pagado», le llega un correo con su liga y entra a PoloTab «para llevar» con la nota
`PICK-UP WEB · pagado · PU-XXXX`, la hora y el pago como «otro» con el id de Mercado Pago. Si es lo antes posible
se publica ya; si es para más tarde, 40 min antes (o su anticipación + 15 min, si es más; el cron corre cada
15 min). Después el POS manda: «listo para
recoger» (o la comanda terminada en el comandero) y «entregado» se ven en la página del cliente (y «listo» le
manda un correo). Telegram solo avisa
problemas: PoloTab falló, el total del POS no cuadra, pago tarde o anulado en el POS.

**Cambiar o borrar sin pagar:** el cliente, en la página de su pedido: «Cambiar pedido» lo borra y regresa todo al
carrito; «Borrar pedido» solo lo borra. Los dos liberan la hora. Si después paga la liga vieja de Mercado Pago, se
le devuelve solo. Si no hace nada, el apartado vence a los 15 minutos.

**Cancelar:** solo un gerente, en `/admin` → «Pick-up en línea de hoy» → «Cancelar y devolver». Mercado Pago
devuelve el total y el pedido se anula en el POS. Si Mercado Pago no devuelve, no se cancela.

**Prenderlo:** en `apps/api/wrangler.jsonc`, `"PICKUP_ORDERS": "on"` (necesita Mercado Pago y PoloTab
configurados; «Estado de la configuración» en `/admin` dice qué falta). Para apagarlo, cualquier otro valor: los
pedidos ya pagados se siguen mandando al POS y reflejando.

**Antes de abrirlo a clientes (prueba de la etapa 2):** con el interruptor prendido, el equipo hace pedidos de
prueba de verdad (con pago y devolución desde el admin) y revisa en el POS que cada uno salga con las mismas
bebidas, opciones y total. La etapa queda cuando 20 pedidos cuadran al centavo.

## 8. Riesgos

- **Hora pico:** sin cupo por bloque, la web puede llenar la barra. Por eso el cupo es parte de la etapa 2.
- **No-shows:** el pedido ya está pagado; definir cuánto se guarda (p. ej., hasta el cierre).
- **Comisión de Mercado Pago:** la **absorbe el café** (decidido): en línea cuesta lo mismo que en la barra.
- **Webhooks de PoloTab** sin firma documentada: igual que hoy, del webhook solo se usa el id y se vuelve a pedir
  el dato a la API.
- Facturación (CFDI) fuera del alcance inicial.
