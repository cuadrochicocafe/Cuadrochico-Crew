# Cambios · pedidos de mayoreo

Versiones con [semver](https://semver.org/lang/es/): **mayor** si cambia algo que el equipo o los clientes tienen que
hacer distinto, **menor** para funciones nuevas, **parche** para arreglos. Las tres partes del monorepo
(`packages/core`, `apps/api`, `apps/web`) llevan la misma versión.

## 1.21.0 · el menú y mayoreo con la línea de la home

**Para clientes**

- **Arriba:** la franja azul de la barra con el logo en blanco y un enlace a «Inicio» (cuadrochicocafe.com).
- **Menú en línea (`/menu`):** el título va en el azul, con el mismo aviso de la home de si hoy está abierto,
  cerrado o es feriado (amarillo cuando está abierto). Cada producto es un renglón con su foto cuadrada, y las
  secciones van en pestañas que se quedan arriba al bajar.
- **Mayoreo:** «Bebidas frías para tu evento» en el azul, con el mínimo y los descuentos como en «Para tu evento»
  de la home. Fotos más grandes (4 columnas en la compu) y el «+» de 44 px.
- **El pedido:** la barra de abajo es marina, dice cuántas bebidas llevas y el total, y el botón naranja abre el
  pedido. El naranja con texto marino es el del botón principal en todas las pantallas, como «Pedir para recoger».
- Fichas, carrito, calendario, pago y las páginas de seguimiento usan los mismos colores, esquinas rectas y una
  sola letra (Outfit). Ya no se usa la letra de mano ni la serif.

**Cómo funciona**

- Los colores viven en `:root` de `apps/web/src/styles.css`, con los mismos valores que la home. El admin
  (`html.staff`) regresa sus valores de antes, así que se ve igual.
- Ningún flujo cambia: productos, precios, carrito, pagos, direcciones y correos siguen igual.
- Sale la dependencia `@fontsource/caveat`.

## 1.20.0 · fotos en los dos menús

**Para clientes**

- **Mayoreo:** las tarjetas y la ficha de cada bebida ya traen su foto en lugar del dibujo de colores.
- **Menú en línea (`/menu`):** cada producto lleva una miniatura en la lista y la foto grande al abrirlo. Lo que
  todavía no tiene foto muestra el logo en un cuadrito, para que la lista quede pareja.

**Cómo funciona**

- 22 fotos en `apps/web/public/fotos` (WebP: 800×600 para la ficha y 240×240 para la lista; 520 KB todas juntas).
- Se enlazan por el **nombre del producto** en `packages/core/src/photos.ts` (sin acentos ni mayúsculas), así que
  sirven igual para el POS y para mayoreo. Una foto puede servir a varios productos parecidos.
- Sin foto todavía: la temporada (Corn Bliss Latte, Nevado de Guayaba), Limonada, sándwiches y pan.

## 1.19.0 · cuadrochicocafe.com es la home de Cuadrochico

- La página de enlaces pasa a ser la home. Arriba va el logo en grande sobre el azul de la barra, si hoy está
  abierto, cerrado o es feriado, y el botón naranja «Pedir para recoger», que lleva a /menu. Cuando está abierto,
  el aviso se pone amarillo, como el rótulo prendido.
- Debajo de la foto de las latas: «Las frías para llevar te las sellamos en lata, aquí en la barra».
- «De temporada» toma las bebidas de la sección del POS que se llama «temporada», con su precio. Si una se acaba,
  dice «Se acabó por hoy». Si la sección no existe o el menú falla, esa parte no sale.
- «Para tu evento» lee de la configuración el mínimo de bebidas y los descuentos de mayoreo (hoy 6, 12 y 24).
- «Ven a la barra» trae la dirección, el horario de la semana, la foto de la fachada, cómo llegar, la tarjeta de
  lealtad, Instagram y TikTok.
- El horario de la home sale de `storeHours` en la configuración (el de la ficha de Google). Mientras no se llene,
  usa el de pick-up. Las horas de pick-up y mayoreo no cambian.
- Los enlaces se siguen editando en /admin, con los mismos ids, y cada clic sigue contando por /ir/ID. Menú,
  mayoreo, cómo llegar, lealtad y redes tienen lugar fijo; cualquier otro enlace sale en «Ven a la barra».
- Si se cae la base de datos, la home abre igual con ligas directas, y /ir/ID regresa a la home en vez de dar error.
- Al compartir la liga sale la foto de las latas. Google recibe los datos de la cafetería (dirección, horario y
  redes) y hay un robots.txt.
- Las fotos van en WebP (de 14 a 80 KB) y solo se carga la letra Outfit. Sin JavaScript.

## 1.18.0 · números: margen por producto, matriz del menú, histórico y resumen semanal

**Para gerentes (admin)**

- **«Margen por producto»** (7, 28 o 90 días): margen bruto, venta sin IVA, costo y qué parte de la venta tiene
  costo. El costo de cada receta se calcula en el servidor igual que la Calculadora de la app del equipo (insumos
  con sus unidades, preparados en cascada, envase para llevar y costo fijo; precios de la app primero y luego los
  del catálogo). La venta del POS trae IVA: el margen se calcula sin él.
- Cada producto del POS se liga solo con la receta del mismo nombre. Lo que no se liga sale en **«Sin receta»**
  para elegirla, o marcar «No lleva receta» (merch, bolsas de grano). Las **opciones** (shot extra, jarabe) pueden
  ligarse a una receta y suman sus insumos.
- **Matriz del menú:** estrellas, caballos, rompecabezas y perros (popularidad × margen), con qué hacer con cada uno.
- Avisa qué recetas tienen ingredientes sin precio (su costo sale bajo).
- **Histórico:** un cron propio (6 veces por hora) carga hacia atrás las ventas anteriores del POS, 25 por vuelta,
  hasta poco más de un año. El tablero de ventas dice si sigue cargando.
- **Números de la semana por Telegram:** los lunes a las 7:31, al chat de dueños y gerentes
  (`TELEGRAM_OWNERS_CHAT_ID`, nunca al del equipo): ventas contra la semana anterior, ticket, margen, lo más y lo
  menos vendido y hasta 3 ideas. Se puede ver antes en Configuración › «Ver los números de la semana».

Pendiente: cambiar un ingrediente por opción (leche de avena en lugar de entera), historial de precios (hoy se
costea con los precios actuales) y merma con los conteos (etapa 3).

## 1.17.0 · página de enlaces: diseño propio y tarjeta de lealtad

- Diseño nuevo, como una carta de café impresa y no como botones de plantilla: nombres grandes con la tipografía
  de la marca, renglones con líneas finas, el primer enlace destacado en azul, Instagram y TikTok como texto al pie.
- Arriba, a mano, el horario de hoy según la hora: «Hoy abrimos de 8:00 a 21:00», «Abierto hasta las 21:00»,
  «Ya cerramos por hoy» o el feriado.
- Se suma «Tarjeta de lealtad» (registro en Motive). Se puede mover en el admin.
- Las fuentes de la marca salen en `/fonts/` con nombre fijo (las copia la compilación de la web desde @fontsource).

## 1.16.0 · página de enlaces en cuadrochicocafe.com

- **cuadrochicocafe.com** es nuestra página de enlaces (como Beacons): menú y pedidos para recoger, pedidos de
  mayoreo, cómo llegar, Instagram y TikTok. `www.` manda ahí mismo.
- Se arma en `/admin` → «Página de enlaces» (gerentes): agregar, quitar, ordenar, esconder; cada enlace con sus
  clics de 7 días y totales.
- La página se arma en el servidor, sin JavaScript: abre rápido en el navegador de Instagram.

## 1.15.1 · dominio propio: pedidos.cuadrochicocafe.com

- La app (mayoreo, `/menu`, pick-up y admin) ya vive en **https://pedidos.cuadrochicocafe.com**. Los correos, la
  vista previa al compartir y las ligas nuevas usan esa dirección.
- La dirección de `workers.dev` sigue funcionando: ligas viejas, la app del equipo y los webhooks de PoloTab y
  Mercado Pago no se rompen.
- En Turnstile hay que agregar el hostname `pedidos.cuadrochicocafe.com` al widget «Pedidos» (si no, pedir falla
  en el dominio nuevo).

## 1.15.0 · cambiar o borrar un pick-up sin pagar; menú al día

**Para clientes**

- En la página de un pedido que falta pagar salen **«Cambiar pedido»** (lo borra y regresa todo al carrito para
  agregar, quitar o cambiar) y **«Borrar pedido»**. Los dos liberan la hora. Si ya venció, sale «Volver a pedirlo».
  Uno pagado no se puede borrar ahí (eso es cancelar y devolver, en el admin).
- Si alguien paga un pedido que ya había borrado (la liga de Mercado Pago seguía abierta en otra pestaña), se le
  devuelve solo y avisa a Telegram.
- El logo de arriba en el menú y en la página del pedido regresa al menú, no a mayoreo.
- El menú se relee de PoloTab si tiene más de 1 minuto (antes 5), ahí mismo: lo que se desactiva en el POS deja
  de salir enseguida. Lo agotado (pausas) se sigue revisando cada 30 s. Al pagar un pick-up también se revisa,
  para no cobrar algo que se acaba de agotar.

Los pedidos sin pagar ya se liberaban solos a los 15 minutos; los links de «Ver mi pedido» del menú solo
muestran los de hoy.

## 1.14.3 · «listo» del pick-up desde el comandero

- Terminar la comanda en el comandero (todos sus productos) ya cuenta como **listo**: la página del cliente
  pasa a «¡Listo!» y le llega el correo. Antes solo contaba marcar el pedido «listo para recoger» en el POS
  (eso también sigue funcionando). Solo aplica a pick-up en línea, no a mayoreo.

## 1.14.2 · vista previa de la liga del menú

- Al compartir la liga de `/menu` (WhatsApp, Instagram, Facebook) la vista previa dice «Menú · Cuadrochico» y
  «Pide en línea, paga con Mercado Pago y recoge hoy en la barra», con el logo; ya no «Pedidos de mayoreo».
  `/menu` sale de `apps/web/menu.html` (misma app que `index.html`, con su título y etiquetas de vista previa).
- La liga de mayoreo también trae logo en su vista previa.

## 1.14.1 · tiempos del pick-up por sandwich y por tamaño

**Para clientes**

- La primera hora para recoger ya depende del pedido: **10 min** si es solo de barra (3 piezas incluidas, +2 min
  por cada una de más), **20 min** si lleva sandwich (+5 min por cada sandwich de más) y **al menos 30 min** si el
  pedido es de $500 o más. Antes era la preparación más lenta + 5 min de margen + 2 min por pieza.
- La pestaña del navegador ya no dice «Pedidos de mayoreo» en el menú y en la página del pedido.

**Para el equipo**

- Un pedido grande para más tarde entra al POS con más tiempo: 40 min antes, o su anticipación + 15 min si es más.

## 1.14.0 · pedir y pagar en línea para recoger hoy (menú digital, etapa 2, apagado)

**Para clientes** (cuando se prenda `PICKUP_ORDERS`)

- En `/menu`, cada producto se arma y se agrega al pedido («Agregar al pedido», con cantidad). Abajo sale
  «Ver pedido» con las piezas y el total.
- Al terminar: se revisa el pedido, se elige **«lo antes posible»** o una hora de hoy (bloques de 10 min), se
  ponen nombre, teléfono y correo y se **paga completo con Mercado Pago** (mismo precio que en la barra, sin propina).
- Página del pedido (`/pickup/CÓDIGO`) en vivo: Pagado → En preparación → ¡Listo! Correo al pagar (con la liga) y
  cuando la barra lo marca listo en el POS.
- Frío o caliente ya no sale marcado solo: el cliente lo elige. El grupo «F/C» se llama «Temperatura». En el
  americano la leche sale «Sin leche» por omisión.

**Para el equipo**

- Los pedidos en línea entran solos al POS «para llevar» con la nota «PICK-UP WEB · pagado», ya cobrados:
  lo antes posible, al momento; para más tarde, 40 minutos antes. «Listo» y «entregado» se marcan en el POS.
- Máximo 3 pedidos en línea por bloque de 10 minutos; el último bloque es 30 minutos antes de cerrar.
- En `/admin`, **Pick-up en línea de hoy**: los ven todos; un gerente puede **cancelar y devolver** (Mercado Pago
  regresa el total y se anula en el POS) o mandarlo al POS si se atoró.
- Telegram solo avisa problemas (PoloTab falló, el total no cuadra, pago tarde, anulado en el POS).
- No cambia la app del equipo (la de los baristas): no hay que actualizar la guía en PDF.

**Técnico**

- Migración 0015: tabla `pickup_orders` (con los datos del POS de cada línea al pedir) y `pickup_events`;
  `catalog_json` en `pos_menu` con los ids de precio, impuesto y menú del POS de cada producto (`readPosMenu`).
- Reglas puras en `packages/core/src/pickup.ts` (horarios, cupo, carrito, pedido al POS) con pruebas; el cupo se
  revisa en la misma consulta que guarda el pedido. Códigos `PU-XXXX`; el webhook de Mercado Pago los separa de
  mayoreo.
- `GET /api/pickup/horarios`, `POST /api/pickup`, `GET /api/pickup/:code`, `GET /api/admin/pickup`,
  `POST /api/admin/pickup/:code/cancel` y `/pos`. Interruptor `PICKUP_ORDERS` en `wrangler.jsonc` (apagado).
- Los límites de cada grupo de opciones se leen de `quantityConstraint` de PoloTab.

## 1.13.1 · ventas de prueba de hasta $10 y sin «N/A» en las leches

**Para el equipo**

- **Revisar pagos y ventas del POS** ahora muestra las ventas de prueba de hasta $10 (antes solo de hasta $2), para
  que salga una venta de prueba de $5.

**Para clientes**

- En el menú digital (`/menu`), la opción «N/A» de las leches ya no sale en los lattes ni en las demás bebidas con
  leche. En el americano sale como «Sin leche» (es para pedirlo negro).

## 1.13.0 · tablero de ventas del POS

**Para el equipo (gerentes)**

- En `/admin`, **Ventas del POS** con 7, 28 o 90 días: ventas, tickets y ticket promedio contra el periodo
  anterior; ventas por día (también como tabla); mapa de calor de tickets por día de la semana y hora; lo más
  vendido; opciones más pedidas (leches, jarabes, grano) y formas de pago.
- Cuenta solo ventas **completadas** del POS guardadas desde la 1.9.0 (todavía no hay histórico anterior).

**Técnico**

- Migración 0014: `lines_json` y `pay_method` en `pos_sales` (se llenan al guardar; las ventas anteriores se
  completan solas en el cron, 100 por vuelta) y `names_json` en `pos_menu` para nombrar productos.
- Las sumas se hacen en D1 (`json_each`), no en el Worker. `GET /api/admin/ventas?days=7|28|90`, solo gerentes.

## 1.12.1 · sin queso crema en el menú digital

- La sección de **queso crema** ya no sale en `/menu`.

## 1.12.0 · ficha para armar la bebida y menú más limpio

**Para el equipo**

- El menú digital ya no muestra **Pan de Pan, galletas, merch ni extras** (la lista está en
  `HIDDEN_MENU_SECTIONS` de `core/publicMenu.ts`).
- Al tocar un producto se abre una **ficha** desde abajo: las opciones son botones (leche: elige 1; jarabe:
  opcional), lo agotado sale punteado y no se puede elegir, y el **total** cambia al momento. El botón «Pedir en
  línea» dice «muy pronto» hasta la etapa 2.
- Si algo se agota con la ficha abierta, se quita solo.

**Técnico**

- Los grupos guardan `min` y `max` (del POS si los manda; si no, una sola y obligatoria cuando hay una opción sin
  costo). «Revisar menú digital» ahora lista los campos de un grupo para confirmar los límites reales.
- Reglas de la ficha en core: `defaultSelection`, `toggleChoice`, `selectionTotal`, `missingGroups`.

## 1.11.0 · menú digital en vivo de verdad

**Para el equipo**

- Lo que se pausa en el POS sale como «Se acabó por hoy» en el menú digital en **menos de un minuto**, aunque
  no llegue el webhook de PoloTab: al abrir `/menu`, si la última revisión de pausas tiene más de 30 s, se
  vuelve a preguntar a PoloTab ahí mismo. La página se actualiza sola cada 20 s.
- Productos nuevos, precios o productos desactivados se revisan cada 5 minutos mientras alguien tenga el menú
  abierto (y al momento con el webhook del catálogo).
- Una pausa vista así también avisa al Telegram de gerentes, como las demás.

**Técnico**

- Migración 0013: `checked_at` en `polotab_pauses` y `pos_menu` para que, aunque muchos clientes tengan el menú
  abierto, se pregunte a PoloTab como máximo una vez cada 30 s (pausas) y cada 5 min (menú).

## 1.10.1 · revisar el menú digital

**Para el equipo**

- En `/admin` › Estado de la configuración, **Revisar menú digital** lee el menú de PoloTab en ese momento, lo
  guarda y dice cuántos productos entraron (y, si no se pudo, qué mandó PoloTab para ajustarlo).
- El menú digital ahora entiende nombres que PoloTab mande como `title` o `displayName`.

## 1.10.0 · menú digital en vivo (solo ver)

**Para el equipo**

- Nueva página **`/menu`** con el menú del POS para clientes: secciones, precios y opciones (leches, jarabes).
  Lo que se pausa en PoloTab sale tachado como «Se acabó por hoy» en segundos (con el webhook de pausas) o en
  15 minutos como máximo; la página se actualiza sola cada 30 segundos.
- Todavía no se puede pedir ni pagar (etapa 2). Las fotos y descripciones se agregan después de la sesión de
  fotos.

**Técnico**

- `GET /api/menu` (caché pública de 15 s). El menú se guarda ya armado en `pos_menu` (migración 0012) con cada
  lectura de precios de PoloTab; las pausas se aplican al servirlo. Reglas en `core/publicMenu.ts`.

## 1.9.0 · ventas del POS guardadas y revisión de pagos

**Para el equipo**

- Desde esta versión se guarda cada venta del POS (pedido completo con líneas y pagos) para el tablero de
  números: al momento por webhook y cada 15 minutos de respaldo.
- En `/admin` › Estado de la configuración, **Revisar pagos y ventas del POS** dice cuántas ventas hay guardadas
  y cómo quedó registrado el pago de las últimas ventas de $2 o menos (la venta de prueba de $1 con la terminal
  «Online»), para ajustar los pagos de Mercado Pago.

## 1.8.0 · avisos de lo que se pausa en el POS

**Para el equipo**

- Cuando se pausa algo en PoloTab (porque se acabó), llega al Telegram de gerentes «⏸️ Pausado en el POS», y
  «▶️ Disponible otra vez» al quitar la pausa. Si se pausan todos los productos con un mismo nombre (p. ej. todos
  los «Cold Brew»), llega como uno solo: «Sin Cold Brew». Leches, jarabes y grano salen con su grupo.
- El resumen de las 7:31 dice qué **sigue pausado** en el POS.
- Se revisa cada 15 minutos y, con el webhook de pausas de PoloTab activado, a los ~20 segundos.

## 1.7.0 · ejemplos de los avisos del equipo

**Para el equipo**

- En `/admin` › Estado de la configuración, el botón **Mandar ejemplos de los avisos del equipo** manda al grupo
  de Telegram un ejemplo de cada aviso (marcado «🧪 EJEMPLO») y el resumen de las 7:31 con los datos de hoy.

## 1.6.0 · avisos para gerentes en Telegram

**Para el equipo**

- El resumen de las 7:31 trae una sección **«👥 Equipo»**: estado del conteo semanal, lo que hay que comprar según
  el último conteo, preparaciones por hacer o sin anotar en una semana, tareas especiales del día, si llegaron los
  cierres de ayer y quién falta o qué turno sigue sin cubrir. Llega aunque no haya pedidos.
- **Recordatorio a las 5:31 p. m.** (miércoles a domingo) si falta el conteo semanal de Cocina o Cafetería.
- **Avisos al momento** de lo que manda la app: cierres de turno (tareas que no se hicieron y novedades), conteos
  semanales con lo que quedó por comprar, preparaciones en el mínimo, pedidos extra y urgentes, avisos urgentes y
  cambios de horario (peticiones, ausencias, quién cubre, cancelaciones).

## 1.5.1 · cerrado en Nochebuena y Fin de año

**Para clientes**

- El 24 y el 31 de diciembre ya no se pueden elegir para entregas. Salen en el calendario como feriado
  («Nochebuena» y «Fin de año»), igual que los feriados oficiales, y se cierran solos cada año.

## 1.5.0 · el pedido en el POS cuando se prepara

**Para el equipo**

- Los pedidos aparecen en el POS a la **hora de apertura** del día en que se preparan, no a las 7:00 (el POS
  está apagado a esa hora). Con 24 bebidas o menos es el día de la entrega; con más de 24, o si la entrega es en
  la primera hora después de abrir, el último día abierto antes de la entrega. Se saltan los días cerrados
  y los festivos.
- La nota del pedido en el POS dice el día y la hora de entrega (o de recoger) y que todo va **sin hielo**.

**Para clientes**

- El jarabe de plátano ahora se llama **Banana**, como en la barra.

## 1.4.1 · el botón del POS desde que se marca pagado

**Para el equipo**

- Arreglo: al marcar un pedido pagado, la tarjeta no mostraba la línea de PoloTab ni **Mandar al POS ahora**
  hasta recargar la página. Ahora salen desde el primer momento.

## 1.4.0 · el pedido en el POS, desde el admin

**Para el equipo**

- Cada pedido pagado dice en su tarjeta del admin cómo va en PoloTab: borrador (y a qué hora lo ve la barra), ya
  en el POS, quitado del POS, o el error si PoloTab falló.
- Botón **Mandar al POS ahora** (solo gerentes): publica el borrador en la vista de entregas del POS sin esperar
  a las 7:00 del día de la entrega. Sirve para probar o para adelantar un pedido. Pide confirmación.

## 1.3.2 · pulido

**Para clientes**

- Si ya tienes varios pedidos sin pagar, la tienda ahora te dice exactamente eso en vez de un error genérico.

**Para el equipo**

- Arreglo: los pedidos pagados se quedaban atorados como borrador con «PoloTab calculó un total de −$…». PoloTab
  no suma las bebidas de un borrador, así que ese total no sirve para comparar. Ahora el total se revisa al
  publicar, la mañana de la entrega, y si no cuadra llega un aviso a Telegram. Los pedidos atorados se arreglan
  solos en la siguiente revisión (cada 15 minutos).
- Toda llamada a otro servicio (Mercado Pago, PoloTab, correo, Telegram, calendario) se corta a los 10 segundos
  en lugar de quedarse colgada. Limpieza interna del código sin cambios visibles.

## 1.3.1 · pedidos al POS prendidos

**Para el equipo**

- Se prende `POLOTAB_ORDERS`: desde esta versión los pedidos pagados entran solos a PoloTab (ver 1.3.0). Los
  pedidos pagados que ya estaban por entregar también se mandan. No los vuelvas a capturar en el POS.

## 1.3.0 · pedidos pagados al POS

**Para el equipo**

- Con `POLOTAB_ORDERS = "on"` (viene apagado), cada pedido pagado entra solo a PoloTab: como borrador al
  confirmarse el pago y en la vista de entregas del POS a las 7:00 del día de la entrega. Lleva «Frio», «Tolva»,
  la nota de cold brew, el descuento de mayoreo y el anticipo ya cobrado, y el total cuadra al centavo.
- Lo que hace el barista en el POS se refleja en la tienda: listo, saldo cobrado y entregado. Cancelar en la
  tienda borra o anula el pedido en el POS.
- Telegram avisa si un pedido no pudo entrar, si lo anularon en el POS o si un pago del admin falta en el POS.
- «Estado de la configuración» muestra **Pedidos al POS**.

**Para clientes**

- El correo de «tu pedido está listo» sale cuando la barra lo marca listo en el POS.

## 1.2.0 · precios desde PoloTab

**Para el equipo**

- Los precios de mayoreo salen del POS: si cambias el precio de una bebida, una leche o un jarabe en el
  Backoffice de PoloTab, la tienda lo cobra en máximo 15 minutos (al momento si el webhook está configurado).
  Los pedidos que ya estaban hechos conservan su precio. El descuento por volumen sigue igual.
- Telegram avisa cada cambio de precio, si algún producto ya no se pudo leer (se queda el precio anterior) y si
  PoloTab lleva más de 24 h sin responder.
- «Estado de la configuración» en el admin muestra cuándo se leyeron los precios por última vez.
- Sin la llave de PoloTab, todo sigue como antes (precios de `menu.json`).

**Para clientes**

- Ningún cambio visible: los precios de hoy son los mismos en la tienda y en el POS.

## 1.1.0 · preparaciones aparte del inventario

**Para el equipo (app del equipo, versión 45)**

- El conteo de **inventario** y el de **preparaciones** van por separado. El inventario sigue siendo el conteo
  semanal completo por área; ya no incluye preparaciones, así que contarlo completo quita el aviso de
  «Conteo semanal pendiente» sin tener que contar también las preparaciones.
- Las **preparaciones** se anotan sueltas, cuando alguien hace o revisa una: no hay casillas obligatorias,
  se pueden guardar varias veces por semana y no cuentan para el aviso del conteo semanal. Cada preparación
  muestra cuándo se contó por última vez y quién.
- Compras usa el conteo más reciente de cada preparación, sin importar en qué área se anotó.
- En «Equipo» y en la actividad se distinguen los conteos de preparaciones.
- Temporada: salen las preparaciones de otoño y entran las de invierno (jarabe de mantequilla avellanada,
  concentrado y cold foam de elote, espuma de manchego y mermelada de guayaba) en la copia de la página.
  La lista en vivo viene de la pestaña «Preparaciones» de la hoja del catálogo y se cambia ahí.

## 1.0.0 · lanzamiento

Primera versión abierta a clientes.

**Para clientes**

- Menú con opciones, carrito y descuento por volumen (5 % desde 6, 10 % desde 12, 15 % desde 24).
- Calendario con la anticipación según el tamaño del pedido, sin días cerrados ni feriados oficiales.
- Pago con anticipo o total, por transferencia (comprobante por Instagram o correo) o Mercado Pago.
- Página del pedido con su avance, datos de pago, dirección con liga a Maps y cancelación en plazo.
- Correos en cada paso: pedido recibido, falta comprobante, pago recibido, recordatorio un día antes, listo,
  entregado, cancelado (con el reembolso) y vencido. Todos con recibo y botón «Ver mi pedido».
- Aviso de privacidad.

**Para el equipo**

- Admin con login por PIN y roles (gerente y barista), en celular y escritorio, claro y oscuro.
- Reembolso automático por Mercado Pago al cancelar en plazo, también desde el admin.
- Avisos por Telegram, eventos en Google Calendar y resumen diario.

**Seguridad (revisión previa al lanzamiento)**

- Login del equipo: bloqueo que crece con cada ronda de intentos fallidos (hasta 24 h); los nombres que no son
  del equipo no se guardan.
- Script de PINs: 6 a 8 dígitos, sin PINs obvios ni PINs cuya huella quedó publicada en el historial de git.
- Tope de 5 pedidos sin pagar por cliente (mismo correo o teléfono) para que nadie acapare horarios.
- Respuestas de la API sin caché y sin mandar la URL con el token a otros sitios.
- Encabezados de seguridad en la web: CSP, sin iframes de otros sitios (salvo el admin dentro de la app del
  equipo), sin referer a sitios externos, HSTS.
