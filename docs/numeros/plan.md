# Números de Cuadrochico (dashboard interno) · plan

Estado: **etapas 1 y 2 construidas** (1.13.0 y 1.18.0, dic. 2026); resumen semanal listo. Falta la etapa 3 (merma).

## 1. En corto

Un tablero solo para gerentes y dueños que junta **ventas (PoloTab)**, **costos (Excel + recetas de la app)** e
**inventario (conteos de la app)** para contestar: ¿qué vendemos, cuándo, cuánto nos deja cada cosa y dónde se
nos va el dinero? Sin cargar el inventario en PoloTab: el costo lo calculamos nosotros con lo que ya existe.

## 2. Lo que ya tenemos

| Pieza | Dónde está hoy | Estado |
|---|---|---|
| Precio de compra de cada insumo | Excel de Finanzas → pestaña App → servidor cada 15 min | Listo (revisar que estén todos) |
| Recetas y preparados con cantidades | App del equipo › Recetas (en el servidor) | Listo para bebidas; **[VERIFICAR]** comida |
| Costo por receta (en cascada con preparados) | App del equipo | Listo |
| Inventario real | Conteos semanales y de preparaciones | Listo |
| Ventas | PoloTab (`/orders/v1/orders` + webhooks) | Hay acceso; **falta guardarlas** |
| Mayoreo | Nuestro servidor (D1) | Listo |
| Pausas del POS | Nuestro servidor (1.8.0) | Listo |

## 3. Lo que falta y quién lo pone

**De ustedes:**
1. **Que el Excel tenga precio de todos los insumos**, también los de comida (pan, jamón, quesos, verduras),
   desechables (vaso, tapa, popote, bolsa, servilleta) y con la **presentación real** (caja de 6 × 1.5 L, bolsa
   de 1 kg…). Si un precio falta, el costo de ese producto sale incompleto y el tablero lo marca.
2. **Recetas de todo lo que se vende**, no solo bebidas: sándwiches, pan, extras. Con cantidades por porción.
3. **Merma esperada** por insumo cuando aplique (leche que se tira al vaporizar, pan del día).
4. **Comisiones por forma de pago y canal:** terminal (débito/crédito), Mercado Pago, Rappi (% y costo fijo).
5. **Ventas de Rappi** si no entran a PoloTab (reporte mensual en CSV) **[VERIFICAR]**.
6. Opcional, para un estado de resultados: renta, nómina, luz/agua/gas, internet, mantenimiento por mes.
   Sin eso el tablero llega hasta **margen bruto**.
7. Confirmar que la llave de PoloTab puede leer **pedidos históricos** (¿desde cuándo?) y, si se quiere ver
   ventas por hora trabajada, las checadas del personal.

**Nosotros (código):**
1. Guardar cada venta del POS con sus líneas y modificadores (webhook + carga del histórico día por día).
2. **Equivalencias producto del POS ↔ receta**, editables en la app del equipo, con aviso de lo que se vende y
   no tiene receta. Los modificadores también: «Leche de almendra» cambia la leche de la receta; «Jarabe de
   vainilla» suma su receta.
3. **Historial de precios** de insumos (hoy solo guardamos el último) para costear cada venta con el precio
   de ese día.
4. El tablero en `/admin` (gerentes), calculado en el servidor; las reglas de cálculo en `core` con pruebas.

## 4. Qué muestra el tablero

**Ventas**
- Ventas, tickets y **ticket promedio** por día, semana y mes; contra la semana pasada y el año pasado.
- **Mapa de calor por día y hora**: los mejores y peores momentos (para horarios del personal y promociones).
- Por canal: barra, Rappi, mayoreo, pick-up web. Por forma de pago.
- Productos por ticket y combinaciones frecuentes («sándwich + latte»).

**Productos y menú**
- Por producto: unidades, venta, **costo, margen en $ y en %** (con precio de cada canal; Rappi con su comisión).
- **Matriz de ingeniería de menú**: popularidad × margen → *estrellas* (cuidar), *caballos* (vende mucho y deja
  poco: subir precio o bajar costo), *rompecabezas* (deja mucho y vende poco: mover en menú, promover),
  *perros* (quitar o rediseñar).
- **Extras**: cuántos piden leche vegetal o jarabe extra y cuánto dejan (¿se cobra bien?).
- Simulador: «si subo el latte $5» o «si cambio de proveedor de leche» → efecto en el margen del mes.

**Costos**
- **COGS teórico** (ventas × receta × precio del día) y % sobre venta, por día y por categoría.
- **COGS real** = inventario inicial + compras − inventario final (con los conteos semanales).
- **Merma** = real − teórico, por insumo: dónde se pierde (leche, pan, preparaciones que caducan).
- Aviso a Telegram cuando un insumo sube de precio y qué productos bajan de margen.

**Operación**
- Tiempo de preparación (del POS, si lo marca) por hora: ¿la barra se satura?
- Venta por hora trabajada (si se usan las checadas).
- Agotados y pausas: cuántas veces y cuánto se dejó de vender (estimado con la venta normal de esa hora).

**Resumen semanal por Telegram** (lunes): ventas, ticket, top y bottom 5, margen bruto, merma, y 3 sugerencias
concretas («el Cold Brew Tonic es caballo: +$5 sube el margen del mes ~$X»).

## 4.1 Avance

- **1.9.0:** cada venta del POS se guarda completa en `pos_sales` (webhook `orders.*` y cron cada 15 min,
  máximo 10 nuevas y 5 abiertas por vuelta). Falta cargar el histórico anterior.
- **1.13.0 · etapa 1 (ventas) en `/admin`:** totales contra el periodo anterior, por día, mapa de calor día × hora,
  lo más vendido, opciones y formas de pago. Siguiente: confirmar con ventas reales que los productos y nombres se
  lean bien, cargar el histórico, y la etapa 2 (equivalencias POS ↔ receta y margen).
- **1.18.0 · etapa 2 (margen) en `/admin` › «Margen por producto»:** costo por receta en el servidor (mismas cuentas
  que la Calculadora, `core/src/margins.ts`), ligas POS ↔ receta automáticas por nombre y a mano (tabla
  `pos_recipe_links`; también opciones que suman insumos), margen sin IVA por producto, matriz del menú y recetas
  con ingredientes sin precio. **Histórico** con su propio cron (`pos_history`, 25 pedidos por vuelta, hasta 400
  días). **Resumen semanal** los lunes al chat de dueños (`TELEGRAM_OWNERS_CHAT_ID`) con 3 ideas de la matriz.
  Falta: sustituir ingredientes por opción (leche vegetal), historial de precios (hoy: precios actuales),
  comisiones por forma de pago, simulador de precios, avisos de subida de precio y la etapa 3 (merma).

## 5. Etapas

| Etapa | Qué | Listo cuando |
|---|---|---|
| 0 · Datos | Ustedes completan precios, recetas de comida y comisiones. Nosotros guardamos ventas del POS (y histórico). | Las ventas de ayer cuadran con el reporte de PoloTab. |
| 1 · Ventas | Tablero de ventas: días, horas, canales, productos, ticket. | El dueño lo usa en lugar del reporte del POS. |
| 2 · Margen | Equivalencias POS ↔ receta, historial de precios, margen por producto y matriz de menú. | Todo lo vendido tiene costo (o aparece en «sin receta»). |
| 3 · Inventario | COGS real vs. teórico y merma con los conteos. | Primer mes completo con merma por insumo. |
| 4 · Sugerencias | Resumen semanal y avisos de precio; simulador de precios. | — |

## 6. Riesgos

- **Recetas desactualizadas** dan márgenes falsos: el tablero dice desde cuándo no se revisa cada receta.
- **Conteos incompletos** hacen ruido en la merma: solo se calcula con semanas de conteo completo.
- La lista de pedidos de PoloTab no trae las líneas: hay que pedir cada pedido (cuidar límites de la API al
  cargar el histórico; se hace de noche, por partes).
- Datos sensibles: el tablero vive detrás del inicio de sesión de gerente; nada de esto va al repositorio.
