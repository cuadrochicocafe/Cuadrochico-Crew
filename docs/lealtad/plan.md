# Tarjeta de lealtad en la wallet · plan

Estado: **plan** (dic. 2026). Nada construido todavía.

## 1. En corto

Una tarjeta de lealtad **propia** de Cuadrochico que vive en **Apple Wallet y Google Wallet**, como la de hoy, pero
sin pagar la suscripción mensual del proveedor actual y con reglas y mensajes hechos a nuestra medida.

- El cliente se da de alta en una página (nombre, celular, cumpleaños) y toca «Agregar a Apple Wallet» o
  «Agregar a Google Wallet». Sin app ni contraseña.
- En la barra, el barista **escanea el QR de la tarjeta** con el celular de la sucursal (desde la app del equipo,
  no una app aparte) y suma la visita. La tarjeta del cliente se actualiza sola: «4 de 6 visitas».
- Al llegar al premio, el escáner lo muestra («50 % en una bebida») y el barista lo canjea.
- Reusa lo que ya hay: servidor y base de datos, app del equipo, correos, Telegram y las ventas del POS para
  medir.

**¿Por qué sí vale la pena?** El costo fijo baja a ~US$99 al año (cuenta de desarrollador de Apple; Google Wallet es
gratis) más el servidor que ya pagamos. Y abre cosas que hoy no se aprovechan: avisos en la pantalla del celular,
promociones por hora, cumpleaños automático y datos de quién regresa y quién no.

## 2. Cómo funciona una tarjeta en la wallet (lo necesario)

**Apple Wallet** (`.pkpass`):
- Hace falta el **Apple Developer Program** (US$99/año) y, dentro, un **Pass Type ID** con su certificado.
  Conviene darse de alta **como empresa** (pide número D-U-N-S, gratis, tarda de días a un par de semanas) para
  que salga «Cuadrochico» y no el nombre de una persona. **[DECIDIR]** quién es el titular (persona física o moral).
- La tarjeta es un archivo firmado (JSON + imágenes + firma). Lo genera nuestro servidor al darse de alta.
- **Actualizarla** (sumar visitas): el iPhone se registra con nuestro servidor; cuando cambia algo, le mandamos un
  aviso por **APNs** y el iPhone baja la versión nueva. Con `changeMessage` el cambio sale como notificación
  («¡Llevas 5 visitas! A la próxima tienes 50 %»).
- **[VERIFICAR]** APNs pide HTTP/2. Hay que probar si sale directo desde Cloudflare Workers; si no, un servicio
  chico aparte solo para esos avisos (sin costo en el plan gratuito de Google Cloud Run o similar).
- Extras: hasta 10 **ubicaciones** (la tarjeta aparece en la pantalla bloqueada al pasar cerca de la sucursal) y
  fecha relevante.

**Google Wallet** (Android):
- **Google Wallet API**, gratis. Se crea una cuenta de emisor en la consola de Google Pay & Wallet y una cuenta
  de servicio. Google tiene que **aprobar la publicación** antes de que la vea cualquier cliente (mientras, solo
  cuentas de prueba). **[VERIFICAR]** cuánto tarda la aprobación.
- La tarjeta se guarda con una liga firmada («Agregar a Google Wallet»). Las actualizaciones son una llamada
  REST desde nuestro servidor; también se pueden mandar **mensajes** a la tarjeta.

**Lo que la tarjeta muestra:** logo, nombre del cliente, visitas («4 / 6»), siguiente premio y el **QR** con un
código propio del cliente (no su teléfono). La imagen de franja se puede cambiar por temporada.

## 3. Reglas del programa

Empezamos **igual que hoy** para que nadie pierda nada, pero con el sistema listo para más:

| Regla | Hoy | Propuesta |
|---|---|---|
| Visitas | Una por escaneo | Una por escaneo, **máximo 1 cada 4 h** por cliente (evita escanear dos veces la misma compra). |
| Premios | 6 visitas → 50 % en una bebida; 10 → bebida gratis | Igual. El conteo sigue después del 6 y reinicia al canjear el de 10. **[DECIDIR]** si el de 6 se pierde al no canjearlo. |
| Cumpleaños | Bebida en tu cumpleaños | Se activa sola **del día del cumpleaños a 7 días después** y la tarjeta lo avisa. |
| Vencimiento | — | Premios sin canjear vencen a los 60 días (con aviso a los 50). **[DECIDIR]** |

Después (etapa 3), con las mismas piezas:
- **Visita doble** en las horas flojas (las saca el tablero de números) o en días de lluvia.
- **«Te extrañamos»**: si no viene en 30 días, mensaje a la tarjeta con un regalo chico.
- **Lanzamiento de temporada**: aviso a todos (o solo a los más frecuentes) el día que sale la bebida nueva.
- **Niveles** (p. ej. «Cuadrochico de cajón» con 30 visitas al año) y **retos** («prueba 3 bebidas de temporada»).
- **Pedidos web y de mayoreo** también suman (con el pick-up del menú digital).
- **Invita a un amigo**: una visita extra para los dos cuando el invitado viene por primera vez.

## 4. En la barra

- **Escáner** en la app del equipo: abre la cámara y lee el QR.
  - En Android (Chrome) se usa el lector que ya trae el navegador.
  - En iPhone hace falta un lector propio, porque Safari no lo trae. **[VERIFICAR]** qué celular hay en la sucursal.
  - Si la cámara falla, se escribe el código corto que sale debajo del QR.
- Al escanear se ve: nombre, visitas, premio disponible y botón **«Sumar visita»** o **«Canjear premio»**. El
  descuento se aplica en el POS como hoy; el canje queda registrado con quién lo hizo.
- **Opcional (etapa 3):** amarrar la visita a una venta del POS (la última venta de esa caja en los últimos
  5 min). Así se mide qué compran los clientes frecuentes y es más difícil hacer trampa.

## 5. Cambio desde el proveedor actual

1. Pedir al proveedor la **exportación de clientes** (nombre, contacto, cumpleaños, visitas acumuladas) y revisar
   el contrato: plazo de aviso para cancelar. **[VERIFICAR]**
2. Importar a nuestra base con sus visitas. **Nadie empieza de cero.**
3. Mandar a cada cliente su liga para agregar la tarjeta nueva, con **una visita de regalo** por cambiarse.
4. **Un mes con las dos**: en la barra se escanea la que traiga; la vieja se apaga al terminar el mes.
5. Cartel en barra y vasos: «Tu tarjeta Cuadrochico ahora en tu wallet».

## 6. Datos y privacidad

- Se guarda lo mínimo: nombre, celular o correo, cumpleaños (día y mes), visitas, canjes y el registro del
  teléfono para actualizar la tarjeta.
- Actualizar el **aviso de privacidad** (ya existe en `/privacidad`) con la finalidad del programa, y pedir
  aceptación expresa al darse de alta. Mensajes de promoción solo si el cliente acepta recibirlos.
- Botón para **darse de baja** y borrar sus datos.

## 7. Lo que necesitamos de ustedes

1. **Cuenta de Apple Developer** a nombre de la empresa (US$99/año) y, si es empresa, el **D-U-N-S**.
2. **Cuenta de emisor de Google Wallet** (gratis) con el correo de Cuadrochico.
3. **Exportación de clientes** del proveedor actual y fecha límite para cancelar.
4. Qué **celular** hay en la sucursal (iPhone o Android).
5. **Imágenes** para la tarjeta: logo, ícono cuadrado y una imagen de franja (de la sesión de fotos).
6. Decidir lo marcado **[DECIDIR]** en la tabla de reglas.

## 8. Etapas

| Etapa | Qué | Listo cuando |
|---|---|---|
| 0 · Preparar | Cuentas de Apple y Google, exportación del proveedor, reglas decididas, imágenes. | Tenemos certificados y la lista de clientes. |
| 1 · Tarjeta y escáner | Alta del cliente, tarjeta en Apple y Google Wallet, escáner en la app del equipo, visitas y premios, actualizaciones en la tarjeta. Prueba con el equipo. | 20 tarjetas de prueba suman y canjean bien en iPhone y Android. |
| 2 · Cambio | Importar clientes, mandar ligas, un mes con las dos tarjetas, apagar la vieja y cancelar el proveedor. | La suscripción anterior está cancelada. |
| 3 · Más | Cumpleaños automático, «te extrañamos», visita doble en horas flojas, temporada, niveles, pedidos web. | — |

## 9. Riesgos

- **Avisos de Apple (APNs):** si no salen desde Workers, hace falta un servicio chico aparte (ver §2).
- **Aprobación de Google:** puede tardar; mientras, solo Apple o solo cuentas de prueba.
- **Cambio de tarjeta:** algunos clientes no van a agregar la nueva. Por eso la visita de regalo y el mes con las
  dos tarjetas.
- **Trampa** (escanear la misma compra varias veces): límite de 1 cada 4 h, registro de quién escanea y, después,
  amarrar a la venta del POS.
- **Dominio:** las ligas de alta y las de la tarjeta no deben depender de `workers.dev`. Conviene comprar el
  dominio **antes** de imprimir QR (ver `docs/tienda-en-linea/plan.md`).
