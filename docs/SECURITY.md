# Seguridad

Los datos financieros son sensibles. Esta es la superficie de ataque y cómo se cubre cada punto.

## Controles implementados

| Amenaza | Control | Dónde |
| --- | --- | --- |
| Robo de la base de contraseñas | **scrypt** (N=2¹⁶, r=8, p=2, sal aleatoria, parámetros embebidos para poder subirlos); política de longitud ≥ 10, sin contraseñas comunes ni derivadas del email | `security/password.ts` |
| Fuerza bruta / *credential stuffing* | Límite por IP (10/min en rutas de acceso) + bloqueo de cuenta 15 min tras 5 fallos (también en el 2.º factor) | `routes/auth.ts` |
| Enumeración de usuarios | Mismo error y mismo coste (hash ficticio) exista o no el email | `dummyVerify` |
| Robo de contraseña | **MFA TOTP** (RFC 6238; vectores oficiales en tests), anti-replay (paso ya usado se rechaza), 10 códigos de recuperación de un solo uso guardados como hash | `security/totp.ts` |
| Secreto TOTP en la BD | Cifrado AES-256-GCM con `DATA_ENCRYPTION_KEY` | `security/crypto.ts` |
| XSS roba el token | Access token (10 min) **solo en memoria**; el refresh va en cookie `httpOnly` + `SameSite=Strict` + `Secure` (prod) con ruta limitada a `/api/auth` | `lib/api.ts` |
| Robo del refresh token | **Rotación** en cada uso; si un token ya rotado reaparece, se revoca toda la familia (con ventana de gracia de 10 s para pestañas concurrentes) | `/auth/refresh` |
| CSRF | `SameSite=Strict` + cabecera obligatoria `X-Requested-With` + CORS restringido a `PUBLIC_ORIGIN` | `server.ts` |
| Inyección de scripts | CSP estricta (`script-src 'self'`, sin inline), `frame-ancestors 'none'`, `nosniff`, HSTS en producción, `Referrer-Policy: no-referrer` | `server.ts` (helmet) |
| Acceso a datos de otro usuario (IDOR) | Todas las operaciones del almacén reciben `userId`; tests de aislamiento | `store/*`, `test/api.test.ts` |
| Entradas maliciosas | Validación zod en cada ruta, importes enteros acotados, fechas reales, límite de cuerpo 100 kB | `shared`, `routes/*` |
| Fugas en logs | `authorization`, `cookie` y `set-cookie` redactados; sin importes en logs | `server.ts` |
| Fichero de datos robado | AES-256-GCM en reposo (obligatorio en producción), permisos 0600, escritura atómica | `store/file-store.ts` |
| Cuenta de Google que «toma» una cuenta local | No se enlaza automáticamente por email (evita pre-registro); se valida firma, `iss`, `aud`, expiración y `email_verified` | `/auth/google` |
| Privacidad frente a la IA | Solo se envían **agregados anónimos** (porcentajes, medias); jamás notas, fechas exactas ni movimientos individuales | `advice/claude.ts` |
| Perfil financiero expuesto | Se calcula en servidor y ninguna ruta de la API lo serializa; test que busca sus campos en todas las respuestas | `test/api.test.ts` |
| Perfiles en el panel del administrador | **Única excepción, deliberada y apagada por defecto**: el panel (servicio aparte, solo red privada Tailscale, contraseña propia) puede mostrarlos con `PANEL_VER_PERFILES=true` (`servidor.sh perfiles on`, pide confirmación). Es dato personal: debe constar en el aviso de privacidad; sin 5 movimientos no se calcula perfil; no incluye notas ni movimientos sueltos | `panel/perfiles.ts`, `test/panel-perfiles.test.ts` |
| Evaluación psico-económica en el panel | **Segunda excepción, aún más sensible y apagada por defecto**: lectura de conducta (Money Scripts, tacaño↔derrochador, sesgo al presente, inflación del estilo de vida, efecto día de cobro, autocorrección, hábito, ahorro planificado, colchón; con evolución mensual, palancas en euros e hipótesis alternativas) dentro de «Perfiles», solo con `PANEL_VER_PSICO=true` (`servidor.sh psico on`, pide confirmación) y con los perfiles ya activos. Es inferencia sobre una persona, no un diagnóstico: debe constar en el aviso de privacidad (RGPD, transparencia y derecho a oponerse), usarse solo con personas de confianza y no sale por la API de la app. Se calcula solo con reglas en el servidor: no usa IA ni envía nada a terceros; no incluye notas ni comercios | `panel/psico.ts`, `panel/psico-metricas.ts`, `test/panel-psico.test.ts` |
| Actividad, bajas y país de las IP en el panel | El registro de eventos guarda también `data_deleted`, `account_deleted` y `data_exported` (con IP y fecha). Al cerrar una cuenta el evento **no lleva correo ni nombre**: solo un id corto, el plan y cuántos movimientos tenía; el resto del registro de esa cuenta (entradas, IP) sigue ahí hasta que lo sustituyan los eventos nuevos (tope de 5000), igual que antes: debe constar en el aviso de privacidad. El país se calcula **sin salir del servidor** con la tabla de `geoip-country` (MaxMind GeoLite2, solo países; no se consulta ningún servicio externo) y es aproximado (VPN, red móvil). Para las cuentas solo cuentan las entradas correctas y el alta, no los intentos fallidos. `LAN` = IP privada: si aparece en cuentas reales falta `TRUST_PROXY=true`. Licencia GeoLite2: «This product includes GeoLite2 data created by MaxMind, available from https://www.maxmind.com» | `panel/pais.ts`, `panel/datos.ts`, `routes/data.ts`, `test/bajas-y-paises.test.ts` |
| Reportes de fallos | Requiere sesión, límite por IP y 10/día por persona, mensaje ≤ 2000 caracteres; guarda pantalla y dispositivo, no importes; se borran al eliminar la cuenta; el panel los escapa | `POST /api/feedback` |
| Sesión olvidada abierta | Cierre por inactividad (10 min por defecto, `IDLE_TIMEOUT_MIN`): el servidor guarda la última actividad real de cada sesión (solo cuenta la que lleva `X-User-Active`, es decir, con interacción de la persona; el refresco automático no la renueva) y responde 401 `idle_timeout` revocando la familia de tokens. La persona puede excluirse con «Mantener conectado» | `security/idle.ts`, `server.ts`, `/auth/refresh` |
| Phishing / contraseña robada | **Passkeys (WebAuthn)** con huella o PIN del dispositivo: la clave privada no sale del móvil y está ligada al dominio (`rpID`), así que una web falsa no puede usarla. Verificación de usuario obligatoria, desafío de un solo uso (5 min), contador anti-clonado, máx. 5 por cuenta, no se puede quitar el último método de acceso. Solo se guarda la clave pública; no se exporta ni se muestra | `routes/passkeys.ts`, `test/sesion.test.ts` |
| Phishing / contraseña robada en la app de Android | La huella del WebView de Android (que no admite WebAuthn) usa `BiometricPrompt` y una clave AES-GCM del Keystore del teléfono que solo se desbloquea con la huella; el teléfono guarda un secreto aleatorio cifrado y el servidor solo su SHA-256 (`appBiometrics`). Mismas reglas que los passkeys: máx. 5, no quita el último método, cuenta bloqueada tras intentos fallidos | `routes/passkeys.ts` (`/auth/passkey/biometric/*`) |
| Mezcla de datos entre cuentas | Cada movimiento lleva su `account` (≤ 40 caracteres) dentro del mismo usuario; los duplicados se buscan solo en la misma cuenta y el solape entre cuentas solo avisa, nunca borra | `modules/import/service.ts`, `test/cuentas.test.ts` |
| Idioma como vector de inyección | `X-Lang` solo se acepta si es uno de `en/es/it/de`; el idioma nunca se usa como ruta ni como clave de caché sin esa comprobación | `lib/i18n.ts`, `server.ts` |
| Consejos «a fondo» e IA | El análisis detallado es local. Solo con el botón de consentimiento se envía a la IA un resumen de comercios e importes (sin fechas ni notas; IBAN, correos y números largos eliminados); requiere Premium, clave y ≥ 15 movimientos | `advice/detailed.ts`, `advice/claude.ts` |
| Premium para todos | `PREMIUM_FOR_ALL` solo cambia el plan efectivo; no abre ninguna ruta de pruebas (`ALLOW_DEMO_DATA` sigue en `false`) | `lib/plan.ts` |
| Derechos RGPD | Exportar (art. 20) y eliminar la cuenta (art. 17) con confirmación | `/me/export` (incluye periódicos y categorías propias), `DELETE /me` |

## Cuenta de pruebas `admin/admin`

Es una credencial pública a propósito, para probar la interfaz. Se limita así: solo existe con `ALLOW_DEMO_DATA=true`; no tiene privilegios (es un usuario más, con sus datos de demostración); el límite de intentos y el bloqueo siguen activos; y en producción real hay que poner `ALLOW_DEMO_DATA=false`, lo que impide crearla.

## Importación de extractos

- **Análisis como tarea en el servidor** (`POST /api/import/jobs`, `GET|DELETE /api/import/jobs/:id`, `POST /api/import/classify`): el archivo se sube una vez y se analiza en segundo plano para que apagar la pantalla o cambiar de app no lo corte. Solo la dueña de la tarea la ve (otra cuenta recibe 404); una tarea activa por tipo y cuenta; la clave de idempotencia evita duplicarla si la app reintenta la subida; máximo 3 análisis a la vez y 20 minutos por tarea. El archivo sin procesar no se guarda: el resultado se conserva **solo en memoria** unos 120 minutos (o hasta descartarla) y se pierde si el servidor se reinicia.
- **Identificación de comercios con IA** (`modules/import/identify.ts`): los movimientos sin clasificar se agrupan por comercio y a Claude solo llega el nombre saneado (sin IBAN, correos ni números de 9+ cifras) y el importe medio. **Los pagos a personas y las transferencias no se envían nunca.** Lo que la IA no sabe se busca en internet con la herramienta de búsqueda de Anthropic; las búsquedas tienen cupo diario por cuenta (`IMPORT_WEB_LOOKUPS_DAILY`, 150 por defecto, 0 = sin búsqueda web) y las que no llegan a hacerse se devuelven. La categoría debe coincidir con el signo del importe y el resultado se marca como «IA» para que la persona lo revise.
- Rutas `/api/import/preview` y `/commit`: requieren sesión, límite de 20 peticiones por minuto, cuerpo máximo de 16 MB (vista previa) y 4 MB (confirmar), 5000 movimientos por importación.
- El análisis es local en el servidor. La IA solo se usa si el usuario marca la casilla y hay `ANTHROPIC_API_KEY`; antes de enviar se eliminan IBAN, emails y números largos.
- Los Excel (.xlsx) y hojas de LibreOffice (.ods) se leen solo como datos: se descomprime el zip y se interpreta su XML (cadenas, números, fechas); nunca se ejecutan macros, fórmulas ni enlaces externos. Límites: 120 MB descomprimidos en total, 60 MB por parte, 60 000 filas y 80 columnas, para frenar «zip bombs». Los `.xls` antiguos no se admiten. Sin librerías de Excel de terceros (solo `fflate` para el zip).
- El signo de los importes se decide en servidor (`signs.ts`): extractos de tarjeta con gastos en positivo, columnas Dare/Avere o «tipo», y descripciones. La persona puede invertirlo con un botón.
- La categorización usa reglas, el historial de la propia persona (si ya categorizó ese comercio, se repite su criterio) y, solo con consentimiento, la IA. Lo que no se puede saber se deja en «Otros» y se avisa; no se inventa.
- Los IBAN del extracto no se guardan en las notas. La confirmación valida categoría, fecha (no futura) e importe en servidor; el tipo gasto/ingreso se deduce de la categoría.
- Los datos de un extracto real son sensibles. Mientras el despliegue de Render use disco efímero y `ALLOW_DEMO_DATA=true`, **no importes tus movimientos reales ahí**: usa tu servidor propio con `ALLOW_DEMO_DATA=false`.

## Captura de pagos desde el móvil

- **Token personal** (`ecp_` + 32 bytes aleatorios): se muestra **una sola vez**; en el servidor solo se guarda su SHA-256 y se compara en tiempo constante. Solo sirve para **añadir pagos pendientes a su dueño** (`POST /api/capture/in`): no lee movimientos, no cambia ajustes y la respuesta no devuelve ningún dato (`{ok, status}`). Generar uno nuevo o desactivar la captura invalida el anterior al instante. En la app de Android se guarda en el almacenamiento privado de la app (`allowBackup=false`).
- **Endpoint público acotado**: cuerpo máximo 16 kB, 60 peticiones/min por IP, tope de 400 avisos al día por cuenta y como mucho 100 pendientes (30 días) y 30 avisos no reconocidos (7 días). Los fallos de token devuelven siempre el mismo 401.
- **Qué lee Android**: `NotificationListenerService` con el permiso especial «Acceso a notificaciones» que da la propia persona. Solo se procesan las apps que ella marca (lista de bancos conocidos instalados por defecto) y solo los avisos con una cifra; de las demás únicamente se recuerda el nombre de la app para ofrecerla en la lista. El texto se interpreta en el servidor (`modules/capture/parse.ts`, sin IA); el servidor guarda comercio e importe, y de lo no reconocido solo un extracto sin números largos (IBAN, códigos).
- **Nada se duplica ni se pisa**: huella `tipo|importe|comercio` en 10 minutos, identificador del móvil (reintentos de la cola), movimiento igual ya guardado ese día, y un candado por cuenta alrededor de cada lectura-modificación-escritura del estado. Al importar un extracto, lo ya capturado (`source: 'capture'`, ±4 días) sale desmarcado.
- **IA opcional y acotada**: solo para un pago pendiente de comercio desconocido, sin búsqueda web, con tope de 40 al día por cuenta, nunca para ingresos ni pagos a personas (envíos, transferencias, Bizum); se envía solo el nombre saneado del comercio.
- **Otra moneda**: nunca se añade sola; la persona escribe el importe en su moneda.
- **Dictado de Ian** (micrófono): lo hace el navegador (Google/Apple) y solo mientras la persona lo mantiene activo; EConsultor recibe el texto. Las herramientas de Ian que cambian datos (`crear_movimiento`, `deshacer_ultimo_movimiento`) solo actúan sobre la cuenta de quien habla, marcan lo anotado como `source: 'ian'` y solo borran lo anotado por Ian en la última hora.

## Reglas operativas

1. **Nunca** subas `.env` ni `data/` (ya están en `.gitignore`).
2. Genera secretos con `npm run gen:keys`; rota `ACCESS_TOKEN_SECRET` si sospechas filtración (cierra todas las sesiones).
3. **Guarda `DATA_ENCRYPTION_KEY` en un sitio aparte de las copias de seguridad**; sin ella los datos no se pueden recuperar.
4. Expón el servicio solo por HTTPS (Cloudflare Tunnel / Tailscale / Caddy). El puerto 8787 escucha en `127.0.0.1` por defecto.
5. Si hay proxy delante, activa `TRUST_PROXY=true` para que los límites usen la IP real.
6. Mantén Node y dependencias al día (`npm audit` en CI).

## Pendiente (ordenado por prioridad)

- Verificación de email y recuperación de contraseña (requiere SMTP).
- Passkeys / WebAuthn como alternativa fuerte al TOTP.
- Copias de seguridad cifradas y automáticas; prueba de restauración.
- Registro de auditoría con alertas (ya se guardan eventos: login, fallos, MFA, reutilización de refresh).
- Sesiones listadas por dispositivo con revocación individual.
- Revisión externa / prueba de penetración antes de abrirlo a terceros.
- Aviso legal, política de privacidad y base jurídica del tratamiento antes de ofrecerlo al público (RGPD).


## Cobro de Premium (Stripe)

- Sin `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID` y `STRIPE_WEBHOOK_SECRET`, el cobro no existe: la app solo enseña qué incluye Premium y `POST /api/billing/webhook` responde 404.
- El cobro lo hace Stripe en su página (Checkout); la app **no recibe ni guarda datos de tarjeta**, solo el identificador de cliente y de suscripción, el estado y la fecha de fin del periodo (`UserRecord.billing`). La clave secreta vive solo en `.env` (permisos 600) y nunca sale en una respuesta ni en el registro.
- `POST /api/billing/webhook` no tiene sesión: se autentica **solo con la firma** `Stripe-Signature` (HMAC-SHA256 de `marca.cuerpo` con el secreto del webhook, comparada en tiempo constante). Se rechazan firmas incorrectas, cuerpos alterados y avisos de más de 5 minutos (repetición). Lee el cuerpo en bruto solo en esa ruta; el resto de la API sigue con su analizador JSON normal. Límite de 120 avisos por minuto.
- El plan sale del **estado de la suscripción**, no de lo que diga el navegador: `active`, `trialing` y `past_due` (cobro fallido, Stripe reintenta) dan Premium; `canceled`, `unpaid` o `incomplete` lo quitan. Los avisos son idempotentes y se ignora uno más viejo que el último aplicado (Stripe no garantiza el orden). Un plan fijado a mano desde el panel sigue mandando.
- `POST /api/billing/checkout` y `/portal` exigen sesión y tienen límite de 10 por minuto. No se puede abrir un pago si ya se es Premium.
- Al **borrar la cuenta** se cancela antes la suscripción en Stripe; si Stripe no responde, la cuenta no se borra (así nunca se cobra a quien ya no tiene cuenta).
- Cada alta o baja de Premium queda en el registro de la cuenta (`subscription_changed`).

## Ian (asistente con IA, solo Premium)

- `POST /api/ian/chat` exige sesión **y plan Premium** (si no, 403 `premium_required` sin llamar a la IA), clave `ANTHROPIC_API_KEY` en el servidor, límite de 12 peticiones por minuto y un tope diario por cuenta (`IAN_DAILY_LIMIT`, 40 por defecto; si la IA falla, el mensaje no se descuenta).
- `POST /api/market/study` (estudio de mercado informativo) exige sesión **y plan Premium**, la clave `ANTHROPIC_API_KEY`, 10 peticiones por minuto y un tope diario por cuenta (`MARKET_DAILY_LIMIT`, 5 por defecto; si la IA falla, no se descuenta). A la IA solo viaja el texto de la consulta (nunca movimientos ni datos personales). El resultado se valida y normaliza en el servidor (valores permitidos, URLs solo http/https) y los enlaces se abren con `rel="noopener noreferrer nofollow"`.
- Ian **no recibe los datos de golpe**: usa herramientas (resumen mensual, totales por categoría, búsqueda de movimientos, evolución, periódicos, comercios, gastos sin clasificar; todas de solo lectura salvo la siguiente) que el propio servidor ejecuta **siempre sobre las cuentas de quien pregunta**; ninguna acepta un identificador de usuario. Hay un test que comprueba que una cuenta no ve los movimientos de otra.
- **Única herramienta que escribe: `reclasificar_comercio`** (clasificar gastos). Solo cambia la categoría de gastos del propio usuario que **siguen en «Otros»** y cuyo comercio coincide exactamente; nunca pisa una categoría ya elegida, no toca ingresos, no puede borrar ni cambiar importes y la categoría debe existir en esa cuenta (sin «Otros»). Máximo 300 movimientos por llamada. El prompt exige que la persona haya dicho o confirmado la categoría en su último mensaje; aun si un texto malicioso en una nota convenciera a Ian, el daño se limita a recategorizar gastos sin clasificar, reversible en *Movimientos*. Ian solo saca el tema como mucho una vez al día por cuenta. Pruebas en `test/ian-clasificar.test.ts`.
- Lo que sale hacia la API de Anthropic en cada pregunta es el resultado de esas consultas: importes, fechas, categorías y notas **saneadas** (sin IBAN, correos ni números de 9 o más cifras, notas recortadas). No se envía nombre, correo ni datos de acceso. Las notas y comercios llegan como datos y las instrucciones de Ian dicen que nunca se obedecen (defensa frente a texto malicioso guardado en una nota).
- La conversación **no se guarda** en el servidor ni en la base de datos: llega en cada petición (máx. 16 mensajes) y se olvida al responder. En la web solo vive en memoria de la pestaña.
- Las herramientas no pueden escribir ni borrar nada. Máximo 6 rondas de herramientas y 900 tokens por respuesta para acotar el coste.
- Los fallos de la IA se registran con el motivo (nunca la clave) y la persona ve un mensaje genérico.

## Cambiar el plan desde el panel

El panel es de solo lectura sobre la base de datos (el volumen se monta `:ro`). Lo único que puede cambiar es el plan (Premium/Gratuita/Automático) de una cuenta, y lo hace **pidiéndoselo a la app**, que es quien gestiona los datos:

- `POST /api/admin/plan` solo existe si `ADMIN_TOKEN` (≥ 32 caracteres, `openssl rand -hex 32`) está definido. Exige la cabecera `x-admin-token`, comparada en tiempo constante, con límite de 20 intentos por minuto; un fallo se registra y responde 401.
- `GET/PUT /api/admin/ai` y `POST /api/admin/ai/test` (mismas protecciones) permiten fijar desde el panel el modelo de IA y la clave de API de Anthropic. La clave se guarda cifrada con el resto de datos (DATA_ENCRYPTION_KEY), manda sobre `ANTHROPIC_API_KEY` del `.env` mientras exista y solo se devuelve enmascarada (principio y últimos 4 caracteres); el panel no la lee de la base de datos ni la registra. La cabecera `x-admin-token` está en la lista de campos ocultos del registro.
- El panel la llama por la red interna de Docker (`http://app:8787`). La clave vive solo en `.env` y `.env.panel` (permisos 600); no sale en ninguna respuesta.
- `POST /api/plan` del panel exige la sesión del panel y la cabecera `X-Panel: 1` (defensa extra frente a peticiones de otras webs, además de la cookie `SameSite=Strict`).
- Cada cambio queda en el registro de seguridad de la cuenta (`plan_changed`, con el plan anterior y el nuevo).
- Un plan fijado a mano manda sobre `PREMIUM_FOR_ALL`; «Automático» lo quita.
