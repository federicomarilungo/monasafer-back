# monasafer-back — para la IA que trabaje en este repositorio

API de **Monasafer** (NestJS + MongoDB Atlas). La consume `monasafer-front` (HTML, CSS y JS
sin framework, con Vite). Este repo guarda además los documentos del proyecto entero en
[`proyecto/`](proyecto/): backlog, preguntas para Fede, infraestructura. Empezá por
[proyecto/README.md](proyecto/README.md).

## Qué es Monasafer

Gestión de gastos previsoria: tenés tu saldo (plata real en cuenta), cargás los gastos que
vas a tener y la app te dice cuánto te sobra a fin de mes. Eso es el ahorro. El personaje
es un mono que te cuida la plata. Reglas completas en `proyecto/README.md`.

## Reglas

1. **`main` es producción** (cuando exista la app de DO con `deploy_on_push`). Antes de
   pushear: `npx tsc --noEmit`, `npx jest` y `npm run build` tienen que pasar. Después:
   verificar en prod (skill `deploy-verificar`).
2. **Si un cambio toca back y front, primero el back**, retrocompatible.
3. **El balance no se guarda, se calcula** con el motor de `src/motor/` (funciones puras,
   sin Nest ni Mongo). Toda regla nueva de cálculo va ahí con su test en
   `balance.spec.ts`, con montos y fechas de casos reales.
4. **Montos en centavos (enteros)** y meses como texto `AAAA-MM`. Nunca floats para plata.
5. **Todo endpoint nace privado** (cuando exista el login, B2): cada usuario ve solo lo
   suyo; lo público se marca a propósito.
6. Documentos y commits en castellano rioplatense, con el porqué.

## Comandos

```bash
npm ci
npx tsc --noEmit
npx jest
npm run build
MONGO_URI=... npm run start:dev    # local, puerto 3001
```

## API

Sin `MONGO_URI` la API levanta solo con `GET /ping`, `GET /salud` y `POST /admin/consulta`
(`AppModule.crear()`). Con base suma `DatosModule` (`src/datos/`):

| Endpoint | Qué hace |
|---|---|
| `POST /auth/registro`, `POST /auth/login` (públicos) | `{email, clave, nombre?}` → `{token, perfil}`. Token JWT de 30 días firmado con `AUTH_SECRET` |
| `POST /auth/google` (público) | `{credencial}` (ID token del botón de Google) → `{token, perfil, nuevo}`. Verifica con `google-auth-library` contra el Client ID; busca por `googleSub`, si no por email (vincula, borra la contraseña y cierra sesiones viejas con `sesionesDesde`), si no crea la cuenta. Sin Firebase |
| `POST /auth/olvide` (público) | `{email}` → siempre `{ok:true}`; si hay cuenta manda con Resend (`RESEND_API_KEY`) un link `APP_URL/#recuperar=<código>` que vale 1 h y un uso |
| `POST /auth/recuperar` (público) | `{codigo, clave}` → `{token, perfil}`; cierra las otras sesiones |
| `DELETE /perfil` | `{confirmacion: <email>}` borra la cuenta y todos sus gastos, meses y usos (lo exige Play) |
| `GET /auth/config` (público) | `{googleClientId}`: el front muestra el botón solo si hay. Client ID en `src/auth/google.ts` o `GOOGLE_CLIENT_ID` |
| `GET/PATCH /perfil` | nombre, moneda (USD, ARS, EUR, MXN, CLP, COP, UYU, PEN, BRL), idioma (es, en), saldo, `ingresoMensual {monto, diaCobro}` |
| `POST /perfil/cobrar-ingreso` | suma al saldo lo que falta cobrar del mes (el de `ingresoMeses` o el de siempre) y lo deja en 0; se puede volver a cargar otro con el PUT y cobrarlo (409 si no queda nada). Body opcional `{cuentaId, cantidad?}` como al pagar: entra a esa cuenta, o con `'ninguna'` queda cobrado sin sumar (Fede 29/12) |
| `PUT /perfil/ingreso/:mes` | `{monto}`: ingreso distinto ese mes (0 si ya se cobró antes, más con aguinaldo); null vuelve al de siempre. Va en `ingresoMeses` del perfil y del `GET /datos`; el motor lo usa con `ingresoDelMes()`. Meses pasados no (400) |
| `POST /ingresos`, `GET /ingresos?mes=`, `DELETE /ingresos/:id` | ingreso extra en cualquier momento del mes `{monto, detalle?}` → `{ingreso, perfil}`: suma al saldo (borrar lo resta). `GET /datos` trae los del mes en `ingresosExtra`, que `partirBalance` cuenta como del mes. Mona lo propone con `sumar_ingreso`. Con `cuentaId` (y `cantidad` en la moneda de la cuenta si es otra) entra a esa cuenta |
| `GET/POST /cuentas`, `PATCH/DELETE /cuentas/:id`, `POST /cuentas/traspasar` | el saldo repartido (MP, efectivo, dólares): la principal es `saldo` del usuario (nombre en `nombreCuentaPrincipal`) y las otras viven en `cuentas`, cada una en su moneda. `GET /datos` las trae y el front las suma al saldo con la cotización del día; el motor del back (`/meses`, `/proyeccion`) mira solo la principal. Pagar y usar salen de la principal salvo que se mande `cuentaId`. PATCH cambia nombre, emoji, saldo y moneda (el número se relee en la moneda nueva, no se convierte). Se borra aunque tenga plata (deja de contar; el front pide confirmar). Traspaso `{desde, hacia, monto, montoEntra?}` con `'principal'` como id |
| `GET/POST /gastos`, `PATCH/DELETE /gastos/:id` | alta, edición y archivado (DELETE archiva, también los meses pasados: para terminar un fijo se usa `mesFin`) |
| Grupos (`tipo: 'grupo'`, Fede 2/11) | un gasto que junta otros (la Visa): los de adentro son puntuales o fijos con `grupoId`. Dura como un fijo (`mesFin = mesInicio` si es de un mes). En el motor vale `max(monto estimado, suma de adentro)` y lo que falta descuenta lo ya pagado de adentro; la línea trae `items` y `sumaItems`, y los de adentro no aparecen sueltos (salvo en un mes en que el grupo no rige). Pagar el grupo descuenta lo que falta y cubre todo; con el grupo pagado, lo de adentro no se paga ni se desmarca (409). Borrar el grupo borra lo de adentro y restaurar lo trae |
| Tarjetas de crédito (Fede 4/11) | un grupo con `tarjeta: visa\|mastercard\|amex\|otra` (null: grupo común; solo en grupos). Igual que un grupo, pero lo de adentro no se paga por separado (409): se paga el total. El front las crea sin `mesFin` y por defecto carga cada compra el mes siguiente, de una vez. Mona las crea (`tarjeta` en `crear_gasto`) y no propone pagar algo de adentro |
| `POST /gastos/:id/restaurar` | desarchiva (el "Deshacer" del front) |
| `PATCH /gastos/:id` con `cambiosMonto` | `[{desde, monto}]`: el monto cambia desde ese mes en adelante (el motor usa el último que ya rige), así editar no reescribe los meses anteriores |
| `PUT /gastos/:id/meses/:mes` | `{montoDelMes}`: monto distinto solo ese mes (null lo saca) |
| `POST/DELETE /gastos/:id/meses/:mes/pagar` | pagar descuenta del saldo; desmarcar lo devuelve. Body opcional `{cuentaId, cantidad?}` (Fede 3/11): sale de esa cuenta (`cantidad` en su moneda si es otra) y desmarcar la devuelve ahí (a la principal si la cuenta se borró). `cuentaId: 'ninguna'` (Fede 6/11) lo marca pagado sin tocar ningún saldo (`sinSaldo`; desmarcar no devuelve nada; igual en usos). El front pregunta la cuenta solo si hay más de una |
| `GET/POST /gastos/:id/usos`, `DELETE /usos/:id` | usos de reserva (bajan el saldo); con `cuentaId` (y `cantidad`) salen de esa cuenta, como pagar. Una reserva que bajaba sola y pasa a manual en el mes de hoy (PATCH o su primer uso) anota lo que ya bajó con los días como uso sin saldo `porDias` (`consumidoPorDias()` del motor, Fede 30/12): sigue donde estaba en vez de volver a llenarse |
| `GET /datos` | perfil + gastos + estados + usos desde el mes actual, para que el front calcule |
| `GET /meses/:mes`, `GET /proyeccion?hasta=AAAA-MM` | resumen con el motor (hasta 24 meses) |
| `GET /historial?meses=N` | lo gastado en los N meses cerrados (1 a 12, default 3), con `historial()` del motor; los gastos borrados cuentan hasta el mes en que se borraron (`archivadoEn`). Las métricas normales piden 3, las premium 12 |
| `GET /historial?mes=AAAA-MM` | un mes pasado para el calendario: lo gastado y `hayAntes` (algún gasto empezó antes). Hasta 3 meses atrás para todos; más atrás, solo premium (403) |
| `GET /movimientos?mes=AAAA-MM` | pagos (`pagadoEn`) y usos (`createdAt`) del mes con su fecha, nombre y emoji del gasto, para el resumen por día del front (Fede 30/12). En un pago `monto` es lo descontado (0 si fue sin saldo): el front reparte sus propios montos y toma la fecha. Mes que viene 400; más de 3 atrás, premium (403) |
| `POST /comentarios` | `{tipo: idea\|error\|otro\|pedido, texto (hasta 2000), pantalla?}`: propuestas de mejora. Se guardan en `comentarios` (con copia de email y nombre, `estado: nuevo`) y avisan por Resend a `COMENTARIOS_PARA` (default admin@monasafer.com) con reply-to de la persona; sin Resend igual se guardan. 10 por día por persona. Se borran con la cuenta. Resumen semanal (Fede 20/11): los lunes 9:00 ART sale un email con todos los que siguen `estado: nuevo` (`src/comentarios/resumen*.ts`) a `RESUMEN_PARA` (si no, `COMENTARIOS_PARA`); una vez por turno gracias a `envios_resumen`, `RESUMEN_SEMANAL=0` lo apaga |

## Panel de uso (Fede, 31/12/2026)

`src/panel/`. `GET /panel` solo para admins (`admins.ts`: sha256 del email de Fede, más
`PANEL_ADMINS`); a cualquier otro 404, y el perfil trae `panel: true` solo para ellos. Da
usuarios (total, nuevos, activos hoy/7/30 días, si vuelven después de la primera semana,
lista con último día), uso (gastos por tipo, pagos, usos, cajón, partes de la app por
persona), Mona (mensajes y costo por día, cuánto queda de la carga: `IA_CREDITO_USD`,
`IA_CREDITO_DESDE`) y salud (pedidos, errores 5xx y demoras por hora, últimos errores,
reinicios). `RegistroInterceptor` anota cada pedido en memoria y `RegistroUso` vuelca una vez
por minuto a `actividad` (persona y día), `salud_api` (por hora), `errores_api` y
`arranques_api` (estas tres con TTL de 90 días). Los días activos también salen de los rastros
con fecha (gastos, pagos, usos, cajón, Mona), así hay historia de antes del panel.
Avisos: `VigiaService` manda mail (Resend, `PANEL_AVISOS_PARA` o admin@) si la base se
desconecta 10 min o fallan 5+ pedidos y 20% en la hora (`VIGIA=0` lo apaga); la caída entera
la ve `.github/workflows/vigia.yml` cada 10 min y abre un issue que menciona a Fede.

## Cajón de bananas (K1)

`src/cajon/`. Bolsillos (`bolsillos`) con su unidad y decimales (USD 2, BTC 8); la
cantidad es la suma de `movimientos_cajon` (entero de unidades mínimas), que son la
auditoría: `ahorro` (sale del saldo), `retiro` (vuelve al saldo), `gasto` / `ingreso`
(se editó el total, con detalle) y `traspaso` (dos movimientos con el mismo `grupo`).
Un bolsillo puede tener `cotizacion {moneda, valor}` (centavos por 1 unidad, puesta a mano):
manda sobre la de mercado al valuar el cajón (lo que no cotiza, o el valor propio de Fede).
- `GET /cajon`, `PUT /cajon/orden {ids}`, `POST/PATCH/DELETE /cajon/bolsillos[/:id]` (se borra vacío, o con algo adentro con `?conPlata=1`: deja de contar y no vuelve al saldo; PATCH cambia
  nombre, emoji, unidad y `cotizacion`, y `decimales` solo con el bolsillo vacío).
- Grupos del cajón (Fede, 2/11): `grupos_cajon` `{nombre, emoji, orden}` juntan bolsillos
  (`grupoId` en el bolsillo, al crear o con PATCH; null lo saca), sobre todo inversiones
  ("Cartera IOL" con los índices). No guardan plata: valen lo que suman sus bolsillos (lo
  calcula el front). `POST/PATCH/DELETE /cajon/grupos[/:id]`; borrar deja sus bolsillos
  sueltos. Comparten el orden con los bolsillos: `PUT /cajon/orden` acepta ids de los dos.
- `POST /cajon/ahorrar {monto, origen: mes|acumulado, bolsilloId?, cantidad?}`: sin
  bolsillo va a "Sin asignar" (uno por usuario, en su moneda).
- `POST /cajon/bolsillos/:id/ajustar {cantidad, detalle}`, `.../retirar {cantidad, monto}`,
  `POST /cajon/traspasar {desde, hacia, cantidad, cantidadEntra?}`.
- `PATCH/DELETE /cajon/movimientos/:id`: corrige o borra y ajusta el saldo; nunca deja un
  bolsillo en negativo, salvo los ajustes a mano: `ajustar` acepta un total negativo (plata
  de otro que tenés guardada y resta del total del cajón).
- `GET /cajon/cotizaciones` (público a propósito): `{base:'USD', porUsd, fecha}`, unidades
  de cada código por 1 USD. Coinbase (respaldo open.er-api + CoinGecko), oro de gold-api
  (respaldo CoinGecko PAX Gold, onza troy) y ARS al dólar MEP de dolarapi. `dolares` trae
  compra y venta de cada dólar de dolarapi (oficial, blue, bolsa, CCL, cripto, tarjeta,
  mayorista); el perfil guarda cuál usa la persona (`dolar`, default `bolsa`, Fede 20/11) y el
  front pasa USD → pesos a la compra y pesos → USD a la venta. Caché de 1 h
  (`src/cajon/cotizaciones.ts`). La moneda base es `monedaCajon` del perfil (default: la de
  la cuenta); el front convierte (un bolsillo en `g` se valúa como oro).
- Cartera de inversiones (Fede 25/10 y 02/11): un bolsillo con `mercado` es una inversión;
  la unidad es el ticker o símbolo, uno por mercado y ticker, y no cambia. `cedear` (BYMA en
  pesos, 0 decimales), `byma` (acciones argentinas en pesos, 0), `usa` (acciones y ADRs de
  EE.UU. en dólares, 4 decimales) y `cripto` (8 decimales, se valúa con las cotizaciones).
  Crear acciones o CEDEARs pide premium (403); las cripto son gratis (ya lo eran como
  ahorro). Lo ya cargado se sigue viendo si vence. `GET /cajon/precios?mercado=&simbolos=`
  (público) da `{moneda, precios}` en centavos de data912.com (caché 20 min, sin las
  versiones en dólares de BYMA, `src/cajon/mercados.ts`); `GET /cajon/cedears` es el de
  siempre. Las cripto comunes de Binance (`CRIPTO_BINANCE`) que no trae Coinbase salen de
  la API pública de Binance. Lo que falta se pide con `POST /comentarios` `tipo: pedido`.
`GET /datos` trae `ahorros` del mes para `partirBalance` (motor/ahorro.ts): balance del
mes + acumulado de meses anteriores.

## Premium (épica S)

`src/premium/`. Quien no paga tiene usos gratis guardados en el usuario (`usosGratis`:
3 vistas de métricas, 10 mensajes al asistente); premium vale hasta `premiumHasta`.
- `POST /premium/usar {funcion}`: gasta una vista gratis (o nada si es premium).
- `POST /asistente {mensajes:[{rol, texto}]}`: Claude Haiku 5.5 (`@anthropic-ai/sdk`,
  `ANTHROPIC_API_KEY`) con herramientas que solo **proponen** (`crear_gasto`,
  `pagar_gasto`, `usar_reserva`, `editar_gasto`, `monto_del_mes`, `terminar_gasto`, `borrar_gasto`,
  `cambiar_saldo`, `cambiar_ingreso`); el front muestra cada propuesta y la persona confirma con
  los endpoints de siempre. `crear_gasto` con `ya_pagado` (Fede 21/11, "Pagué algo") propone un puntual
  de este mes que nace pagado (`yaPagado` en la propuesta; nunca en una tarjeta): el front lo crea y lo paga desde la cuenta elegida. `cargar_cartera` (CEDEARs con cantidad, o valor en pesos para que el front deduzca).
  Con `imagen {tipo: image/jpeg|png|webp, datos: base64}` (solo premium; si no, `requierePremium`
  sin gastar mensajes) Mona lee una captura: ticket, resumen de tarjeta o portafolio del broker.
  Con `contexto` (texto, hasta 6000) Mona recibe el resumen de Métricas (gasto por mes y por
  categoría con sus gastos) del botón "¿Cómo gasto menos?" y ahí sí da ideas para recortar (Fede 30/12).
  Con `estado` (texto, hasta 6000) el front manda cómo está hoy con los números de la pantalla (saldo de
  todas las cuentas, por gastar, lo que sobra, lo que queda de cada reserva) y Mona contesta preguntas con
  eso (Fede, 31/12). El back le pasa además las cuentas con su id: `pagar_gasto`, `usar_reserva`,
  `sumar_ingreso` y `crear_gasto` ya pagado llevan `cuenta_id` si la persona nombró la cuenta (la propuesta
  trae `cuentaId`, el front la deja marcada); si no, el front pregunta como a mano. Las reglas
  (`REGLAS_MONA`, iguales para todos) van con caché de prompt y lo de cada persona en otro bloque; `uso_ia`
  guarda `cacheLeida`/`cacheEscrita` y el costo las cuenta a 0,1× y 1,25×.
  La imagen va con el último mensaje y no se guarda; el body JSON acepta hasta 3 MB (`main.ts`).
  Prompt y validación en `src/premium/asistente.ts`. Cada llamada
  queda en `uso_ia` (tokens y costo); tope global `IA_PRESUPUESTO_DIARIO_USD` (default 1)
  y 60 mensajes por día por premium. Si cambiás de modelo, agregá su precio en `PRECIOS`.
- Suscripción web con Mercado Pago (`MP_ACCESS_TOKEN`, precio `PREMIUM_PRECIO_ARS`,
  default 3000): `POST /premium/suscribir` crea un plan de MP para esa persona (`preapproval_plan`, así
  paga con cualquier cuenta de MP) y devuelve el link; la suscripción que nace se asocia
  por `planId` (si
  el cobro no se puede iniciar, reinicia `usosGratis` y devuelve `{url:null, regalo:true}`:
  no se bloquea a nadie porque no le pudimos cobrar);
  `POST /pagos/mercadopago` (webhook público) relee la suscripción en la API de MP y, si
  está `authorized`, extiende premium hasta el próximo cobro + 3 días; `POST
  /premium/sincronizar` hace lo mismo al volver (si todavía no llegó la notificación, busca
  en MP por el plan); `POST /premium/cancelar` corta la
  renovación. Si se perdió una notificación, al leer el perfil o usar algo premium con
  premium vencido hace menos de 40 días y una suscripción activa, el back relee MP (una vez
  por hora por usuario). Si el próximo cobro ya pasó (tarjeta rechazada), no extiende.
  Borrar la cuenta cancela la suscripción. `GET /premium/config` (público)
  dice si pagos y asistente están activos.
- `POST /premium/prueba {activo}`: cualquier cuenta prende premium por un año o lo apaga
  (y se reinician los usos gratis). Es el botón 👑 al lado del sonido, para todos (Fede,
  23/10).

Pedidos repetidos: si llega un POST/PUT/PATCH/DELETE idéntico (usuario, URL y body) a otro que
todavía se está procesando, recibe la misma respuesta y no se hace dos veces
(`src/auth/sin-duplicados.interceptor.ts`, por los toques repetidos en Guardar). Solo en curso:
apenas termina, el mismo pedido vale de nuevo.

Login, registro, Google y recupero tienen límite de intentos por IP y por email
(`src/auth/limite.ts`, en memoria; 429 al pasarse).

Todo pide `Authorization: Bearer <token>` (guard global `UsuarioGuard`) salvo lo marcado
con `@Public()`, y cada consulta filtra por el usuario: ver el test "un usuario no puede
ver ni tocar lo de otro" en `src/datos/api.spec.ts`, que prueba la API entera contra
`mongodb-memory-server`. Los meses se calculan en hora argentina (`TZ` en `main.ts`). En prod todo cuelga de `/api`
(https://monasafer-4lh7x.ondigitalocean.app/api/...).

## Consultas a la base desde el entorno cloud

El protocolo de Mongo no sale del entorno cloud (solo HTTPS por proxy), así que Claude
mira los datos con `POST /api/admin/consulta` y el header `X-Admin-Key: $ADMIN_API_KEY`
(la misma clave en la app de DO y en el entorno cloud). Solo lectura: `colecciones`,
`find`, `count` y `aggregate`, hasta 500 documentos y 10 s; rechaza `$out`, `$merge`,
`$where`, `$function` y `$accumulator` (`src/admin/consulta.ts`). Cada consulta queda en
los logs de DO. Sin `ADMIN_API_KEY` (o con menos de 24 caracteres) responde 503.

```bash
curl -s -X POST https://monasafer-4lh7x.ondigitalocean.app/api/admin/consulta \
  -H "X-Admin-Key: $ADMIN_API_KEY" -H 'Content-Type: application/json' \
  -d '{"operacion":"find","coleccion":"gastos","filtro":{"tipo":"fijo"},"limite":20}'
```

Si el entorno no tiene `ADMIN_API_KEY`: `POST /api/admin/consulta-abierta` con el mismo body más
`email` (solo cuentas de `CUENTAS_ABIERTAS`, Fede 20/11/2026). Fuerza el filtro a ese usuario, no
deja `$lookup`/`$unionWith`/`$facet` y nunca devuelve `hashClave`. Se apaga con
`CONSULTA_ABIERTA=0`; se saca antes de lanzar (L14).

Para algo que necesite escribir o acceso total: Remote Control en la PC de Fede, con
`mongosh` y su `MONGO_URI`, siempre con su OK.

Para probar con base sin tocar Atlas: `mongodb-memory-server`. Desde el entorno cloud
Atlas no se alcanza en forma directa (solo sale HTTPS por proxy).
