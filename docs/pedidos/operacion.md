# Pedidos de mayoreo · Manual de operación

Qué hacer en el día a día y cómo activar lo que falta. Los comandos con `wrangler` se corren en PowerShell
desde `apps/api` (`cd C:\...\Cuadrochico-Crew\apps\api`), con la sesión de Cloudflare ya iniciada.

- Sitio de clientes: https://pedidos.cuadrochicocafe.com (mayoreo) y https://pedidos.cuadrochicocafe.com/menu
  (menú y pick-up).
- Admin del equipo: https://pedidos.cuadrochicocafe.com/admin, o la tarjeta "Pedidos de mayoreo" dentro de la
  app interna.
- La dirección anterior, https://cuadrochico-pedidos.cuadrochico-api.workers.dev, sigue funcionando (ligas
  viejas, app del equipo y webhooks que apuntan ahí). Lo nuevo se comparte con el dominio propio.

---

## Pendiente de activar

Cada paso es independiente. Ninguno rompe nada si todavía no se hace.

**¿Cómo saber qué falta?** En `/admin`, con sesión de gerente, abre **Estado de la configuración** (abajo de
los pedidos). Muestra cada pieza con ✅ lista, ⚠️ revisar o ⛔ apagada, y qué hacer en cada caso; nunca muestra
claves ni contraseñas. Ahí mismo hay botones para **mandar un correo de prueba** a la dirección que escribas y
**un mensaje de prueba a Telegram**: úsalos después de cargar cada secreto para confirmar que quedó bien.
El botón **Revisar pagos y ventas del POS** dice cuántas ventas del POS hay guardadas y cómo quedó el pago de
las últimas ventas de $10 o menos (sirve para una venta de prueba de $1 a $10 con la terminal «Online»).
El botón **Mandar ejemplos de los avisos del equipo** manda al grupo un ejemplo de cada aviso (marcados con
«🧪 EJEMPLO», con datos inventados) y, al final, cómo saldría hoy el resumen de las 7:31 con los datos reales.

### 1. Publicación automática

**Qué hace:** cada vez que se une un PR a `main` y las pruebas pasan, GitHub publica solo. Ya no hace
falta correr `pnpm run deploy` a mano. El flujo ya está en `.github/workflows/ci.yml`; sin la llave se
salta y deja un aviso en la pestaña Actions.

1. **Crear la llave en Cloudflare** (la tiene que crear el dueño de la cuenta de Cloudflare):
   - Ve a _Mi perfil → API Tokens → Create Token_.
   - Usa la plantilla **Edit Cloudflare Workers**.
   - En _Permissions_ agrega **Account → D1 → Edit**; hace falta para aplicar migraciones.
   - En _Account Resources_ elige solo la cuenta de Cuadrochico.
   - Crea la llave y cópiala. Solo se muestra una vez.
2. **Copiar el Account ID:** en _Workers & Pages_, columna derecha, "Account ID".
3. **Guardarlos en GitHub.** Esto lo tiene que hacer un **administrador del repo**: como colaborador no
   tienes ese permiso, así que debe hacerlo el dueño de la organización `cuadrochicocafe`.
   - Ve al repo → _Settings → Secrets and variables → Actions → New repository secret_.
   - Crea `CLOUDFLARE_API_TOKEN` con la llave.
   - Crea `CLOUDFLARE_ACCOUNT_ID` con el Account ID.
4. **Probar:** une cualquier PR. En _Actions_, el trabajo **deploy** debe terminar en verde.

**Recomendado:** en _Settings → Branches_, protege `main` para exigir que pase **check** antes de unir.
También lo hace un administrador.

### 2. Anti-bots (Cloudflare Turnstile)

**Qué hace:** evita pedidos falsos de bots que aparten horarios. Es invisible para el cliente. Si
fallara, el cliente ve un enlace para pedir por chat.

> ⚠️ **El orden importa.** Si se carga la clave secreta antes de publicar la clave de sitio, **todos los
> pedidos fallan**. Primero la clave de sitio, después la secreta.

1. **Crear el widget:** en Cloudflare, _Turnstile → Add widget_.
   - Nombre: "Pedidos".
   - Hostnames: `pedidos.cuadrochicocafe.com` y `cuadrochico-pedidos.cuadrochico-api.workers.dev`.
   - Modo: **Invisible**.
2. **Publicar la clave de sitio** (_Site Key_). Es pública, así que se puede compartir sin problema.
   - Pégala en `apps/web/.env.production` como `VITE_TURNSTILE_SITE_KEY=...`.
   - Haz commit y publica: con la publicación automática basta con unir el PR; sin ella, `pnpm run deploy`.
3. **Cargar la clave secreta** (_Secret Key_), solo cuando lo del paso 2 ya esté publicado:
   `npx wrangler secret put TURNSTILE_SECRET`
4. **Probar:** haz un pedido de prueba desde el celular. Si sale el error "No pudimos verificar que eres
   una persona", borra la clave secreta con `npx wrangler secret delete TURNSTILE_SECRET` y revisa el
   hostname del widget.

### 3. Avisos por Telegram (pedidos, equipo, recordatorios y errores)

**Qué hace:** el equipo recibe en un grupo de Telegram:
- pedidos nuevos;
- pagos confirmados;
- cancelaciones, con el monto a devolver o la confirmación de que Mercado Pago ya reembolsó;
- **alertas de errores** del sistema: máximo una cada 10 minutos por tipo, para no llenar el chat;
- lo del **equipo** (conteos, cierres, agotados, horario) y los recordatorios: ver «Resumen diario y avisos».

1. **Crear el bot:** en Telegram, busca **@BotFather**, escribe `/newbot` y sigue los pasos. Al final te da
   el **token del bot**.
2. **Crear el grupo:** crea un grupo (por ejemplo "Pedidos Cuadrochico"), agrega al bot y a quien deba
   recibir avisos.
3. **Obtener el ID del grupo:**
   - Escribe en el grupo `/start@nombre_de_tu_bot`.
   - Abre en el navegador `https://api.telegram.org/bot<TOKEN>/getUpdates`, cambiando `<TOKEN>` por el
     token del bot.
   - Busca `"chat":{"id":-100…`. Ese número, con el signo menos, es el ID.
4. **Cargar ambos datos:**
   - `npx wrangler secret put TELEGRAM_BOT_TOKEN`
   - `npx wrangler secret put TELEGRAM_CHAT_ID`
5. **Probar:** haz un pedido de prueba. Debe llegar "🆕 Pedido nuevo" al grupo.
6. **Números de la semana (opcional, solo dueños y gerentes):** las ventas y el margen **no** van al grupo del
   equipo. Crea otro grupo solo con dueños y gerentes, agrega al mismo bot, saca su ID igual que en el paso 3 y
   cárgalo con `npx wrangler secret put TELEGRAM_OWNERS_CHAT_ID`. Los lunes a las 7:31 llega ahí el resumen de la
   semana (ventas, ticket, margen, lo más y lo menos vendido e ideas). Para verlo antes: admin › Configuración ›
   «Ver los números de la semana».

### 4. Correo al cliente (la liga de su pedido)

**Qué hace:** al pedir, el cliente recibe un correo con la liga para ver su pedido, lo que pidió y cómo
pagar. También recibe un aviso cuando se confirma el pago, cuando está listo, si se cancela o si vence.
Sin esto, el cliente solo ve la liga en pantalla y, si la pierde, no la puede recuperar.

Hay dos formas. Si están las dos, se usa Gmail.

#### 4a. Desde el Gmail de Cuadrochico (gratis, sin dominio)

Se manda desde `cuadrochicocafe@gmail.com`, hasta unos 500 correos al día. Todo se hace **con esa cuenta**.

1. **Proyecto de Google Cloud:** entra a console.cloud.google.com. Usa el proyecto del calendario o crea
   uno nuevo, por ejemplo «Cuadrochico».
2. **Activar Gmail:** *APIs y servicios → Biblioteca*, busca **Gmail API** y dale **Habilitar**.
3. **Pantalla de consentimiento** (*Google Auth Platform* o *Pantalla de consentimiento de OAuth*):
   - Tipo de usuario **Externo**. Nombre de la app: «Cuadrochico». Correo de soporte: el de Cuadrochico.
   - En *Acceso a los datos* agrega el permiso `https://www.googleapis.com/auth/gmail.send`.
   - En *Público*, dale **Publicar app** («En producción»). Si se queda «En prueba», el permiso vence
     cada 7 días y los correos dejan de salir. No hace falta que Google la verifique.
4. **Credencial:** *Clientes → Crear cliente* (o *Credenciales → Crear credenciales → ID de cliente de
   OAuth*), tipo **Aplicación web**. En *URI de redireccionamiento autorizados* agrega
   `https://developers.google.com/oauthplayground`. Copia el **ID de cliente** y el **Secreto**.
5. **Dar el permiso una vez:** entra a developers.google.com/oauthplayground.
   - Engrane (arriba a la derecha) → marca **Use your own OAuth credentials** y pega el ID y el secreto.
   - En *Step 1*, escribe `https://www.googleapis.com/auth/gmail.send` en el cuadro de abajo y dale
     **Authorize APIs**. Entra con la cuenta de Cuadrochico. Si dice «Google no verificó esta app»:
     *Configuración avanzada → Ir a Cuadrochico* y **Permitir**.
   - En *Step 2*, dale **Exchange authorization code for tokens** y copia el **Refresh token**.
6. **Cargar los datos** en Cloudflare (*Workers & Pages → cuadrochico-pedidos → Settings → Variables and
   Secrets → Add*, tipo **Secret**), o con `npx wrangler secret put NOMBRE` desde `apps/api`:
   - `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` y `GMAIL_REFRESH_TOKEN`.
   - `MAIL_FROM` ya viene en `apps/api/wrangler.jsonc` (`Cuadrochico <cuadrochicocafe@gmail.com>`): no lo
     agregues en el panel. Las variables de texto del panel se borran en cada publicación.
   - Opcional: `MAIL_REPLY_TO` si quieres que las respuestas lleguen a otro correo.
7. **Probar:** haz un pedido de prueba con tu correo. En el admin, el historial del pedido debe decir
   `email_sent`; si dice `email_error`, ahí viene el motivo. Si dice que el permiso venció, repite el paso 5
   y cambia solo `GMAIL_REFRESH_TOKEN`.

Para quitarle el permiso a la app: myaccount.google.com/permissions con la cuenta de Cuadrochico.

#### Qué correos le llegan al cliente

| Momento | Correo | Lo dispara |
|---|---|---|
| Hace su pedido | «Tu pedido CC-… en Cuadrochico»: resumen, recibo y cómo pagar | El cliente |
| Transferencia por vencer sin comprobante | «Falta tu comprobante» (una vez) | Cron |
| Se confirma el pago | «Recibimos tu pago»: recibo y saldo | Mercado Pago, o **Marcar pagado** en el admin (también si el pedido ya había vencido) |
| Se registra otro pago sin cambiar el estado | «Recibimos tu pago» o «Pedido liquidado» con el recibo | El admin al cambiar lo pagado |
| Un día antes de la entrega | «Tu pedido es mañana / hoy»: cuándo, dónde y saldo (una vez; no si pidió hace menos de 12 h) | Cron |
| Está listo | «Tu pedido está listo», con «Cómo llegar» | Admin |
| Se entrega | «Pedido entregado · ¡gracias!»: recibo, invitación a Instagram y «Hacer otro pedido» | Admin |
| Se cancela | «Pedido cancelado»: cuánto se le devuelve y por dónde, o por qué no aplica | Cliente o admin |
| Vence sin pago | «Tu pedido venció» con «Hacer un pedido nuevo» | Cron |

Cada correo queda en el historial del pedido en el admin («email_sent»), así hay registro de qué se le avisó.

#### Cómo se ven los correos

- Llevan el logo, un recuadro con el pedido (código, fecha y dirección con liga a Google Maps) y las redes en
  el pie. El logo se sirve desde `apps/web/public/email/` (PNG: los correos no muestran SVG).
- **Todos** traen el botón **Ver mi pedido**. La liga se arma con `ADMIN_TOKEN`: si algún día cambias ese
  secreto, las ligas ya enviadas siguen sirviendo, pero los correos nuevos de pedidos anteriores dirán «abre la
  liga del primer correo» en lugar del botón.
- Los avisos llevan la barra de avance (Recibido · Pagado · Listo · Entregado) y, cuando hay dinero de por
  medio, el recibo con cada producto, descuento, total, pagado y por pagar.
- `PUBLIC_URL` en `apps/api/wrangler.jsonc` es la dirección del sitio (para el logo y las ligas del cron). Si
  un día hay dominio propio, cámbiala ahí.

#### 4b. Con Resend (cuando haya dominio propio)

1. **Dominio:** se necesita un dominio propio (por ejemplo `cuadrochico.mx`). Con `@gmail.com` no se puede.
2. **Cuenta de Resend:** crea una cuenta en resend.com (gratis hasta 3,000 correos al mes).
3. **Verificar el dominio:** en Resend, *Domains → Add domain*, y agrega en tu proveedor de DNS los registros
   que te da (SPF, DKIM). Espera a que diga *Verified*.
4. **Crear la llave:** *API Keys → Create*, con permiso *Sending access*.
5. **Cargar los datos:** el secreto `RESEND_API_KEY`, y cambia `MAIL_FROM` en `apps/api/wrangler.jsonc` por
   una dirección de ese dominio, por ejemplo `Cuadrochico <pedidos@cuadrochico.mx>`.
6. **Cambiar de Gmail a Resend:** borra los tres secretos `GMAIL_*` en Cloudflare. Sin ellos se usa Resend.

### 5. Google Calendar (entregas con recordatorios a 72 h y 48 h)

**Qué hace:** cada pedido pagado aparece en el calendario del equipo a la hora de entrega, y se borra si
se cancela. Los pasos están en `apps/api/README.md`, sección **Google Calendar**. Al final, cada persona
debe poner sus notificaciones del calendario del equipo en 72 h y 48 h.

### 6. Precios desde PoloTab

**Qué hace:** la tienda cobra el precio que tiene cada bebida, leche y jarabe en el menú del POS de PoloTab.
Qué bebidas se venden en mayoreo, sus fotos y textos siguen en `menu.json`; el descuento por volumen, en
`settings.json`. Las equivalencias entre los dos están en `packages/core/data/polotab-map.json`.

1. En el Backoffice de PoloTab (_Ajustes → API_), crea una **llave de cuenta** y marca la sucursal.
2. En Cloudflare, agrega el secreto `POLOTAB_API_KEY` con esa llave. Opcional: `POLOTAB_RESTAURANT_ID`
   (si falta, se usa la sucursal del mapa).
3. **Webhook (opcional, para que el cambio se vea al momento):** URL
   `https://cuadrochico-pedidos.cuadrochico-api.workers.dev/api/webhooks/polotab`, con los eventos de
   `prices`, `items` y `unavailable_entities`.
4. Espera 15 minutos y revisa **Precios de PoloTab** en _Estado de la configuración_.

**Si agregas una opción nueva en PoloTab** (p. ej. un jarabe), la tienda solo la cobra con el precio de PoloTab
cuando su id está en `polotab-map.json`; mientras tanto usa el de `menu.json`.

### 7. Pedidos pagados al POS de PoloTab

**Qué hace:** cada pedido de mayoreo pagado entra solo a PoloTab, para que la barra lo vea en la vista de
entregas del POS y el saldo se cobre ligado al pedido.

- Al confirmarse el pago (Mercado Pago o transferencia confirmada en el admin) se crea como **borrador**: todavía
  no aparece en la cola de la barra. Lleva los productos de mostrador, «Frio» y «Tolva» donde el POS los pide,
  en la nota el día y la hora de entrega y que todo va frío, **sin hielo** y con cold brew, un **descuento fijo** para que el total sea exactamente el de la tienda y el anticipo como
  pago (transferencia → «transferencia»; Mercado Pago → «otro» con el número de pago).
- A la **hora de apertura del día en que se prepara** se publica **en preparación** (antes el POS está apagado):
  - **24 bebidas o menos:** el día de la entrega (se preparan en el transcurso del día).
  - **Más de 24, o entrega en la primera hora después de abrir:** el último día abierto antes de la entrega
    (se preparan un día antes).
  - Un gerente puede adelantarlo con **Mandar al POS ahora** en la tarjeta del pedido.
- Desde ahí **el POS manda**: cuando el barista lo marca listo, el cliente recibe el correo de «listo»; cuando cobra
  el saldo y lo cierra, el pedido queda entregado y pagado en la tienda. No hay que tocar el admin.
- Si se cancela en la tienda, el borrador se borra; si ya estaba publicado, se anula en el POS.
- Si PoloTab falla, el pedido **sigue confirmado**; el cron reintenta cada 15 minutos y Telegram avisa una vez.
  También avisa si alguien lo anula en el POS (la tienda no cancela sola) o si se registra un pago en el admin
  después de publicar (hay que registrarlo también en el POS).

**Para prenderlo** (requiere el paso 6):

1. En `apps/api/wrangler.jsonc`, cambia `"POLOTAB_ORDERS": "off"` a `"on"` y publica. Los pedidos pagados que
   ya estaban por entregar también se mandan.
2. En el webhook de PoloTab (paso 6) agrega los eventos `orders.created` y `orders.updated`. Sin webhook
   también funciona: el cron revisa cada 15 minutos.
3. Revisa **Pedidos al POS** en _Estado de la configuración_ y, la primera vez, abre el borrador en el POS para
   confirmar que se ve bien.

**Regla para la barra:** un pedido de mayoreo que ya entró solo **no se vuelve a capturar** en el POS (sería una
venta doble). Para apagarlo, regresa `POLOTAB_ORDERS` a `"off"`.

### 8. Pick-up en línea (menú digital: pedir y pagar para recoger hoy)

Requiere Mercado Pago (secretos `MP_*`) y el paso 7. Reglas y detalle en `docs/menu-digital/plan.md` (sección 9).

1. En `apps/api/wrangler.jsonc`, cambia `"PICKUP_ORDERS": "off"` a `"on"` y publica. En `/menu` aparece
   «Agregar al pedido» y el pago con Mercado Pago.
2. Revisa **Pick-up en línea (menú digital)** en _Estado de la configuración_.
3. Haz un pedido de prueba, revisa en el POS que salga igual (bebidas, opciones y total) y cancélalo desde
   `/admin` → **Pick-up en línea de hoy** → **Cancelar y devolver** (Mercado Pago regresa el dinero solo).

**Regla para la barra:** los pedidos con la nota «PICK-UP WEB · pagado» ya están cobrados: no se cobran otra vez
ni se vuelven a capturar. Se marcan listo y entregado en el POS, como cualquier otro.

---

### 9. Página de enlaces (cuadrochicocafe.com)

La página de la bio de Instagram, en lugar de Beacons: **https://cuadrochicocafe.com** (también
`www.cuadrochicocafe.com` y `/enlaces` en cualquier dirección de la app). Sale del mismo Worker.

- Se edita en `/admin` → **«Página de enlaces»** (solo gerentes): texto, detalle, liga, «Se ve», ordenar con ↑ ↓,
  quitar y **«Agregar enlace»**. Se guarda todo con «Guardar cambios» y se ve al recargar la página.
- El ícono sale solo de la liga o del texto (Instagram, TikTok, WhatsApp, Maps, menú, mayoreo, tarjeta…).
- Cada botón pasa por `/ir/ID`, que cuenta el clic y manda a la liga. El admin muestra clics de 7 días y totales.
  Las vistas previas de Instagram y WhatsApp y los robots no cuentan.
- `cuadrochicocafe.com/menu` también abre el menú, pero la liga que se comparte es
  `pedidos.cuadrochicocafe.com/menu`.
- Para cambiar Beacons por esta: en Instagram → Editar perfil → Enlaces, pon `cuadrochicocafe.com`.

## Día a día

### Días sin entregas

- Los **feriados oficiales de México** (Ley Federal del Trabajo) se cierran solos, cada año: 1 de enero, primer
  lunes de febrero, tercer lunes de marzo, 1 de mayo, 16 de septiembre, tercer lunes de noviembre, 25 de
  diciembre y el 1 de octubre cuando cambia la presidencia. En el calendario salen deshabilitados.
- **Nochebuena (24 de diciembre) y Fin de año (31 de diciembre)** también se cierran solos cada año, como feriado.
  Para cerrar otro día cada año, agrégalo a `closedEveryYear` en `packages/core/data/settings.json`, por ejemplo
  `{ "date": "12-12", "name": "Día de la Virgen" }`.
- Para cerrar otro día (vacaciones, Jueves o Viernes Santo, 12 de diciembre…), agrégalo a `closedDates` en
  `packages/core/data/settings.json`, por ejemplo `"closedDates": ["2027-03-25", "2027-03-26"]`.
- Para abrir en feriados, cambia `closeOnHolidays` a `false` en ese mismo archivo.
- Los pedidos que ya existían para un día que se cierra no se cancelan solos: revisa el admin.

### Resumen diario y avisos

- Todos los días a las 7:31 llega al Telegram del equipo el **resumen del día**: pedidos de hoy y mañana por
  hora (con lo que falta cobrar), comprobantes por revisar y transferencias que vencen en menos de 24 h. Abajo
  viene la parte del **equipo** (sección «👥 Equipo»):
  - 📋 **Conteo semanal** de Cocina y Cafetería: quién y cuándo, o pendiente. El lunes dice «toca esta semana»;
    desde el miércoles, si falta, sale con ⚠️.
  - 🛒 **Por comprar** según el último conteo (insumos en el mínimo o abajo), por proveedor.
  - 🧪 **Preparaciones por hacer** (en el mínimo o abajo) y 🕒 las que nadie ha anotado en más de 7 días.
  - 🧹 **Tareas especiales de hoy**: las que no son diarias (semanales, mensuales, cada 4 meses…), con turno y
    quién las hace, según la pestaña Tareas.
  - 🌙 **Cierres de ayer**: si llegó el matutino y el vespertino (no revisa días cerrados por feriado).
  - 🤒 Quién falta hoy y 📅 peticiones de horario **sin cubrir** de los próximos 3 días.
  Si no hay pedidos ni catálogo del equipo, no llega mensaje.
- **Pausas del POS:** cuando alguien pausa algo en PoloTab porque se acabó, llega «⏸️ Pausado en el POS» y, al
  quitar la pausa, «▶️ Disponible otra vez». Se agrupa por nombre: si pausan **todos** los productos que dicen
  «Cold Brew», llega «Sin Cold Brew (pausaron sus 5 productos)» en vez de cinco líneas. Las leches, jarabes y el
  grano salen con su grupo («Almendra (Tipo de leche)») y, si la pausa tiene hora de fin, «hasta las 9:00 p.m.».
  Se revisa cada 15 minutos; si en PoloTab Developers el webhook tiene marcados los eventos
  `unavailable_entity.created`, `.updated` y `.deleted`, llega a los ~20 segundos (junta las pausas seguidas en un
  solo mensaje). El resumen de las 7:31 lista lo que **sigue pausado**, por si ya llegó y nadie le quitó la pausa.
- A las **5:31 p. m.**, de miércoles a domingo, llega un ⏰ **recordatorio del conteo semanal** si a Cocina o a
  Cafetería todavía les falta. El domingo avisa que es el último día. Si ya está, no llega nada.
- **Al momento**, lo que el equipo manda desde la app (lo que entra por el Google Form de respaldo no se avisa):
  - 🚫 agotados; 🛍️ pedidos extra y 🆘 los urgentes; 📣 avisos urgentes;
  - 🌙 cada **cierre de turno**: cuántas tareas se hicieron, cuáles no y por qué, y las novedades (lo que dice
    «Sin novedad» no se repite);
  - 📋 cada **conteo semanal** completo con lo que quedó por comprar (los parciales no avisan);
  - 🧪 preparaciones anotadas que quedaron en el mínimo o abajo (si todo está bien, no avisa);
  - 📅 peticiones de cobertura, 🔁 de cambio y 🤒 ausencias; 🤝 quién aceptó, ↩️ cancelaciones y ❌ cuando la
    persona a la que se le pidió dice que no.
- Si una pestaña de la hoja del catálogo lleva **más de 24 h sin poder leerse**, llega un aviso (uno al día).
  La app sigue usando la última versión buena mientras tanto.

### Transferencias: revisar el comprobante

El cliente manda la captura del comprobante por **Instagram** (DM a @cuadrochicocafe) o por **correo** a
cuadrochicocafe@gmail.com, con el código del pedido (`CC-…`). La página del pedido y los correos le dan un botón
para cada uno.

1. Revisa el DM o el correo: monto, CLABE destino y concepto (el código del pedido). Si quieres, confírmalo en la
   app del banco.
2. En el admin, busca el pedido por su código y dale **Marcar pagado**. Al cliente le llega el correo «Recibimos
   tu pago».
3. **Revisa pronto:** el horario se aparta 12 h (o hasta 72 h antes de la entrega, lo que pase primero). Si nadie
   lo marca antes, el pedido vence solo. Si ya había vencido, un gerente lo puede confirmar de todos modos.
4. Si el comprobante no sirve, contéstale al cliente por el mismo medio.

Si faltan 3 h para que venza un pedido y no ha llegado el comprobante, al cliente le llega un recordatorio
por correo (una sola vez).

Las transferencias solo se ofrecen si la entrega es en más de 74 h, y el comprobante tiene que llegar 72 h antes.
Para cambiar las 72 h: `payments.transfer.proofLeadHours` en `packages/core/data/settings.json`.

### Reembolsos

| Situación | Qué pasa | Qué hace el equipo |
|---|---|---|
| Se cancela a tiempo (lo cancele el cliente **o el equipo** desde el admin) y pagó con **Mercado Pago** | Se reembolsa el total solo. En el admin dice "Reembolsado automáticamente" y el cliente recibe el monto por correo. | Nada. |
| El reembolso de Mercado Pago **falla** (casi siempre por falta de saldo) | El pedido queda cancelado. El admin dice "Falló el reembolso automático" y llega aviso. | Devolver a mano desde Mercado Pago, en _Actividad → el pago → Devolver_. |
| Se cancela a tiempo y pagó por **transferencia** | El admin muestra el monto a devolver, llega aviso y al cliente se le dice que le escribimos. | Transferir de vuelta a mano. |
| El equipo cancela desde el admin a menos de 72 h de la entrega | No se reembolsa (la misma política que para el cliente). El diálogo de cancelar lo avisa antes. | Si aun así quieren devolver algo, a mano. |
| Pedido hecho con menos de 72 h, o fuera de plazo | El cliente no puede cancelar. | Nada (la política se mostró antes de pagar). |

### Equipo y accesos

**Agregar o quitar a alguien, o cambiar un PIN:**
1. Edita nombres y roles en `usuarios.js` (raíz del repo) y súbelo.
2. Desde `apps/api`, corre `node scripts/staff-pins.mjs` y vuelve a cargar los PIN de todos.

Quitar a alguien cierra su sesión al instante.

**Cerrar todas las sesiones** (por ejemplo, si se pierde un celular): cambia el token de admin con
`npx wrangler secret put ADMIN_TOKEN` y pon un valor largo y nuevo.

**Si alguien se bloquea por intentos fallidos:** la primera vez son 15 minutos; si sigue fallando, el bloqueo
crece (30 min, 1 h… hasta 24 h). Para destrabarlo antes, un gerente puede borrar su fila con
`npx wrangler d1 execute cuadrochico-pedidos --remote --command "DELETE FROM staff_logins WHERE name = 'Nombre'"`.

**PINs nuevos antes del lanzamiento (obligatorio una vez):** las huellas de los PINs viejos quedaron en el
historial público del repo y un PIN de 4 dígitos se adivina a partir de su huella. Todos deben cambiar su PIN
por uno **nuevo de 6 dígitos** con el script de arriba (rechaza los viejos), y después cambia `ADMIN_TOKEN`
para cerrar las sesiones abiertas.

### Errores y registros

- **Avisos:** las alertas de errores llegan por Telegram, una vez que esté configurado.
- **Detalle:** en Cloudflare, _Workers & Pages → cuadrochico-pedidos → Logs_.
- **Webhook de Mercado Pago:** si falla, Mercado Pago lo reintenta solo durante varias horas.

### Respaldos de la base de datos (gratis)

Cloudflare guarda **automáticamente** el historial de la base de datos (D1 Time Travel). En el plan
gratuito son **7 días** y no tiene costo. No hay que configurar nada.

- **Ver el punto actual:**
  `npx wrangler d1 time-travel info cuadrochico-pedidos`
- **Restaurar a un momento del pasado.** Ojo: **sobrescribe la base actual**.
  `npx wrangler d1 time-travel restore cuadrochico-pedidos --timestamp=2026-12-01T18:00:00Z`
  La hora va en UTC: Monterrey + 6 h.
- **Deshacer una restauración:** el comando de restaurar imprime el "bookmark" anterior. Restaura a ese:
  `npx wrangler d1 time-travel restore cuadrochico-pedidos --bookmark=<bookmark>`

Para guardar algo por más de 7 días, exporta una copia a tu computadora (no al repo, que es público):
`npx wrangler d1 export cuadrochico-pedidos --remote --output=respaldo-AAAA-MM-DD.sql`

### Publicar un cambio a mano

Desde la raíz del repo, con la rama `main` actualizada: `pnpm run deploy`. Compila la web, aplica las
migraciones y publica.
