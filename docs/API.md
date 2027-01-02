# API — ERP de demostración

Base URL local: `http://localhost:3000/api`

Documentación interactiva (desarrollo): `http://localhost:3000/api/docs` (Swagger UI generada con `@nestjs/swagger`).

---

## Autenticación

| Tipo | Credencial | Uso |
|---|---|---|
| API key | `X-API-Key: <API_KEY>` | Rutas del portfolio fuera de `/api/erp` (devices, saved-quotes, etc.). |
| Sesión ERP | Cookies httpOnly same-origin | Todas las rutas `/api/erp/*` excepto login y credenciales demo. |

> El prefijo `/api/erp` está exento del `ApiKeyGuard` global porque el ERP tiene su propia sesión. No requiere `X-API-Key`.

La sesión viaja en cookies (Fase 1: sin tokens en `localStorage`):

| Cookie (producción) | HttpOnly | Path | Vida |
|---|---|---|---|
| `__Host-erp_access` | Sí | `/` | 15 min |
| `__Secure-erp_refresh` | Sí | `/api/erp/auth` | 7 días |
| `__Host-erp_csrf` | No | `/` | 7 días |

En desarrollo HTTP (sin TLS) los mismos nombres sin prefijo: `erp_access`, `erp_refresh`, `erp_csrf`. Todas con `SameSite=Lax` y sin `Domain`; en producción además `Secure`. El backend (`ErpAuthGuard`) lee la cookie de access. La cabecera `Authorization: Bearer` solo se acepta si `ERP_AUTH_BEARER_ENABLED=true` (por defecto `false`, retirada en F1-07).

**CSRF:** toda mutación (`POST`, `PATCH`, `PUT`, `DELETE`) bajo `/api/erp/*` requiere:

- `Origin` exacto en la lista de `CORS_ORIGIN` (sin comodines de Vercel).
- Cabecera `X-CSRF-Token` = `HMAC-SHA256(ERP_CSRF_SECRET, sid)`, que coincide con la cookie CSRF (no httpOnly). El frontend la envía con `withXsrfConfiguration`.

`GET`/`HEAD`/`OPTIONS` no requieren CSRF. Las peticiones con `Bearer` quedan exentas. `POST /api/erp/auth/login` solo comprueba `Origin`.

Los roles son `admin` y `seller`. El backend valida el rol en cada request con `@Roles('admin')` donde aplica; el frontend solo oculta acciones como UX.

### Errores comunes

| Status | Cuándo |
|---|---|
| `400 Bad Request` | DTO inválido (`class-validator`, campos desconocidos rechazados por `forbidNonWhitelisted`). |
| `401 Unauthorized` | Sin sesión (falta cookie), sesión expirada/inválida o credenciales incorrectas. |
| `403 Forbidden` | Rol insuficiente (p. ej. seller en facturas/auditoría/transiciones), CSRF ausente/inválido u `Origin` no permitido. |
| `404 Not Found` | Producto, pedido o factura inexistente. |
| `409 Conflict` | Stock insuficiente (`details: { productId, requested, available }`), SKU duplicado, factura duplicada o `RACE` en `POST /auth/refresh`. |
| `422 Unprocessable Entity` | Transición de estado inválida (`details: { from, to }`); misma `Idempotency-Key` con otro cuerpo. |
| `429 Too Many Requests` | Rate limit: login 10 req/min por IP y 30 req/min por cuenta; refresh 30 req/min; global 60 req/min. |

Formato típico de error de dominio:

```json
{
  "statusCode": 409,
  "error": "InsufficientStock",
  "message": "Stock insuficiente para producto 1: solicitado 99, disponible 7",
  "details": { "productId": 1, "requested": 99, "available": 7 },
  "requestId": "123e4567-e89b-42d3-a456-426614174000"
}
```

Todas las respuestas llevan `X-Request-Id` (UUID). Si el cliente envía un `X-Request-Id`
que es UUID se respeta; si no, se genera uno nuevo. Los cuerpos de error incluyen el mismo
`requestId` para correlacionarlos con los logs estructurados (pino).

---

## Auth

### `GET /api/erp/auth/wake` — Público

Ping ligero para detectar cuándo el backend terminó de arrancar (cold start en
hosting gratuito). No toca la base de datos: solo confirma que el servidor
escucha. El login lo consulta con timeout corto mientras muestra un loader con
mensajes rotativos.

```bash
curl http://localhost:3000/api/erp/auth/wake
```

```json
{ "ok": true, "instanceId": "1234-ab12cd", "startedAt": "2026-12-26T10:00:00.000Z" }
```

`instanceId` cambia en cada arranque del backend y es informativo; la identidad de la sesión
se resuelve siempre contra `GET /api/erp/auth/me` (auth check con cookie httpOnly).

### `GET /api/erp/auth/demo-credentials` — Público

Devuelve credenciales solo si `DEMO_MODE=true` y `DEMO_PASSWORD` está configurado.

```bash
curl http://localhost:3000/api/erp/auth/demo-credentials
```

```json
{
  "demoMode": true,
  "admin": { "username": "admin", "email": "admin@erp.demo", "password": "j3kl12j53425o" },
  "seller": { "username": "seller", "email": "seller@erp.demo", "password": "j3kl12j53425o" }
}
```

Con `DEMO_MODE=false` devuelve `{ "demoMode": false }` sin credenciales.

### `POST /api/erp/auth/login` — Público · 10 req/min por IP + 30 req/min por cuenta

Acepta email completo o usuario (parte local del email, p. ej. `admin` o `seller`).
Establece las cookies httpOnly (`access`, `refresh`, `csrf`).

```bash
curl -i -c cookies.txt -X POST http://localhost:3000/api/erp/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin","password":"j3kl12j53425o"}'
```

```json
{
  "user": { "id": 1, "email": "admin@erp.demo", "role": "admin" },
  "demoMode": true
}
```

El cuerpo no contiene `accessToken` ni `sid`: los tokens viajan solo en las cookies httpOnly
(el `sid` va dentro del refresh token, con `Path=/api/erp/auth`).

### `POST /api/erp/auth/refresh` — Público (cookie de refresh) · 30 req/min

Rota el refresh token dentro de una transacción (`SELECT ... FOR UPDATE`) y emite cookies nuevas.

| Respuesta | Significado |
|---|---|
| `200` | Rotación correcta: cookies nuevas (`access`, `refresh`, `csrf`). |
| `401` | Sesión inexistente, revocada, caducada o refresh token reutilizado (que además revoca la sesión). |
| `409` | `RACE`: el token anterior se reenvió dentro de la ventana de gracia de 10 s; el cliente repite la petición. |

### `POST /api/erp/auth/logout` — Público (cookies) · CSRF si hay sesión

Revoca la sesión y borra las cookies. Responde `204 No Content`. Desde el cierre de sesión
el refresh deja de valer al instante **y el access token tampoco**: `ErpAuthGuard` consulta
`erp_sessions` y rechaza (`401`) un token cuya sesión esté revocada o caducada.

### `GET /api/erp/auth/me` — Autenticado

Devuelve `{ id, email, role }` de la sesión actual. Es la **única fuente de identidad**
del frontend: el guard de rutas y `ErpAuthService.validateSession()` lo consultan y guardan
el resultado en un signal.

- `401` → sesión inválida o caducada: el frontend limpia el usuario y redirige a
  `/erp/login?reason=session_expired`.
- Error de red o `503` → **no** cierra la sesión.
- El interceptor `erpUnauthorizedInterceptor` ante un `401` de `/api/erp/*` (excluidos los
  endpoints públicos de auth) hace un único `POST /auth/refresh` compartido (single-flight),
  repite la petición original una sola vez y, si el refresh falla, cierra la sesión y redirige.

---

## Productos (`/api/erp/products`)

| Método | Ruta | Rol | Descripción |
|---|---|---|---|
| GET | `/` | admin, seller | Lista productos no archivados, **paginado**: `?limit=1..200` (default 50), `?offset` y `?search=` (SKU/nombre, ILIKE). Devuelve `{ items, total }`. |
| GET | `/summary` | admin, seller | KPIs de inventario: `{ total, lowStockCount, lowStock[] }` (calculados en SQL). |
| GET | `/moves` | admin, seller | Últimos movimientos de inventario (global). |
| GET | `/:id` | admin, seller | Detalle de producto; `404` si no existe. |
| GET | `/:id/moves` | admin, seller | Movimientos del producto (más recientes primero). |
| POST | `/` | **admin** | Crea producto; stock inicial > 0 genera movimiento `IN` con el usuario autenticado. |
| PATCH | `/:id` | **admin** | Edita `name`, `description`, `priceCents`, `minStock`. |
| POST | `/:id/stock` | **admin** | Ajuste manual `IN`/`OUT` atómico con movimiento y auditoría. |
| DELETE | `/:id` | **admin** | Archiva (soft delete); no borra físicamente. |

### Importación masiva (`/api/erp/products/bulk`) — XLSX/CSV

Controller propio (`erp/products/bulk`) para no colisionar con `:id` del controller de productos.

| Método | Ruta | Rol | Descripción |
|---|---|---|---|
| GET | `/template?format=xlsx\|csv` | admin, seller | Descarga la plantilla XLSX (ZIP sin dependencias) o CSV: hoja `Products` con cabecera `SKU, NAME, DESCRIPTION, PRICE_CENTS, STOCK, MIN_STOCK, PRICE` + 2 filas de ejemplo, y hoja `Instructions`. |
| POST | `/validate` | **admin** | Valida el lote SIN escribir: mismas reglas que `CreateProductDto`, duplicados dentro del archivo y SKU ya existentes en catálogo. Devuelve conteos, `fileErrors` y `rows[]` con `valid`, `errors[]` y `link` (hoja/columna/fila original). `200`. |
| POST | `/` | **admin** | Sube el lote: guarda `erp_import_jobs` + `erp_import_job_rows` y encola el job (BullMQ o cola en memoria). Responde `202 { jobId, status, totalRows }`. Acepta `mode: 'all_or_nothing' \| 'valid_only'` (default `all_or_nothing`) y `fileName`. |
| GET | `/jobs?limit=1..100` | admin (todos), seller (propios) | Historial de jobs de importación. |
| GET | `/jobs/:id` | admin o creador del job | Estado y progreso: `status` (`PENDING\|RUNNING\|DONE\|DONE_WITH_ERRORS\|FAILED`), `totalRows`, `processedRows`, `insertedRows`, `skippedRows`, `invalidRows`, `errors[]` (máx. 100 filas), `error`. |

Reglas de la importación:

- **Límite**: `ERP.md` → 100.000 filas por archivo (`PRODUCT_BULK_MAX_ROWS`), y body JSON `BODY_LIMIT` (default `40mb`). 60.000 filas ≈ 6–12 MB.
- **Validación local primero** (frontend, en el navegador): parseo XLSX/CSV con `DecompressionStream`/DOMParser nativos; el usuario ve errores por fila antes de subir y puede descargar un CSV con los errores. El backend re-valida siempre.
- **Existente = skipped**: nunca se sobrescriben SKU existentes (incluidos archivados).
- **Inserción en chunks** de `ERP_IMPORT_CHUNK_SIZE` (default 500, máx. 1000): un INSERT multi-fila de productos + un INSERT multi-fila de movimientos `IN` por chunk, en una transacción (con `SET LOCAL statement_timeout` ampliado por `ERP_IMPORT_TXN_TIMEOUT_MS`, default 300 s).
- **Idempotencia**: re-ejecutar el job no duplica (SKU insertados pasan a `skipped`).
- **Auditoría**: al terminar se registra `PRODUCT_BULK_IMPORT` (vía outbox) con `jobId`, `fileName`, `mode`, `totalRows`, `inserted`, `skipped`, `invalid`.

### Crear producto

```bash
curl -b cookies.txt -X POST http://localhost:3000/api/erp/products \
  -H "Content-Type: application/json" \
  -H "X-CSRF-Token: $CSRF_TOKEN" \
  -d '{
    "sku": "TEST-100",
    "name": "Producto Test",
    "description": "Opcional",
    "priceCents": 5000,
    "stock": 3,
    "minStock": 1
  }'
```

- SKU se normaliza a mayúsculas y se valida con `^[A-Z0-9][A-Z0-9._-]*$`.
- `priceCents` y `stock` son enteros `>= 0`.
- SKU duplicado → `409`.

### Ajustar stock

```bash
curl -b cookies.txt -X POST http://localhost:3000/api/erp/products/1/stock \
  -H "Content-Type: application/json" \
  -H "X-CSRF-Token: $CSRF_TOKEN" \
  -d '{"type":"IN","qty":5,"reason":"Reposición proveedor"}'
```

- `type`: `"IN"` o `"OUT"`; `qty`: entero `>= 1`; `reason`: texto `<= 120`.
- Si `OUT` supera el stock disponible → `409` con `details`.
- Respuesta: producto actualizado con `stock` nuevo.

### Movimientos de inventario

```json
[
  {
    "id": 2,
    "productId": 1,
    "type": "OUT",
    "qty": 2,
    "reason": "Venta pedido #3",
    "refOrderId": 3,
    "createdBy": 1,
    "createdAt": "2026-12-24T15:00:00.000Z"
  }
]
```

---

## Pedidos (`/api/erp/orders`)

| Método | Ruta | Rol | Descripción |
|---|---|---|---|
| GET | `/` | admin, seller | Lista pedidos **paginado**: `?limit=1..200` (default 50) y `?offset` (default 0). Devuelve `{ items, total }` con orden estable `(created_at DESC, id DESC)`; las líneas se cargan solo de los pedidos de la página. |
| GET | `/:id` | admin, seller | Detalle de pedido con líneas. |
| POST | `/` | admin, seller | Crea pedido `PENDING` y descuenta stock atómicamente. Acepta `Idempotency-Key`: un reintento con la misma clave devuelve el mismo pedido sin descontar stock dos veces. |
| POST | `/:id/status` | **admin** | Transición de estado; `PENDING→PAID` emite factura. |
| GET | `/:id/invoice` | **admin** | Factura del pedido (`null` si aún no emitida). |

### Crear pedido

```bash
curl -b cookies.txt -X POST http://localhost:3000/api/erp/orders \
  -H "Content-Type: application/json" \
  -H "X-CSRF-Token: $CSRF_TOKEN" \
  -d '{
    "customerName": "Cliente Demo SAS",
    "lines": [
      { "productId": 1, "qty": 2 },
      { "productId": 3, "qty": 1 }
    ]
  }'
```

- `lines` requiere al menos una línea con `productId` y `qty >= 1`; líneas repetidas se agrupan.
- Bloquea productos con `FOR UPDATE`, valida stock y descuenta en una sola transacción.
- Stock insuficiente, producto inexistente o archivado → `409`/`404` y rollback completo.
- Respuesta `201`:

```json
{
  "id": 3,
  "customerName": "Cliente Demo SAS",
  "status": "PENDING",
  "totalCents": 102500,
  "createdBy": 2,
  "createdAt": "2026-12-24T15:00:00.000Z",
  "items": [
    {
      "id": 5,
      "orderId": 3,
      "productId": 1,
      "qty": 2,
      "unitPriceCents": 5000,
      "lineTotalCents": 10000,
      "productName": "Producto Test",
      "productSku": "TEST-100"
    }
  ]
}
```

### Transiciones de estado

Estados y transiciones permitidas:

```text
PENDING → PAID | CANCELLED
PAID    → SHIPPED | REFUNDED
SHIPPED, CANCELLED, REFUNDED → (final)
```

```bash
curl -b cookies.txt -X POST http://localhost:3000/api/erp/orders/3/status \
  -H "Content-Type: application/json" \
  -H "X-CSRF-Token: $CSRF_TOKEN" \
  -d '{"status":"PAID"}'
```

> Los ejemplos usan `-b cookies.txt` (cookie jar del login) y `X-CSRF-Token` con el valor de
> la cookie CSRF (`erp_csrf` en desarrollo, `__Host-erp_csrf` en producción).

- `PENDING → PAID`: emite factura con número consecutivo dentro de la misma transacción.
- `PENDING → CANCELLED`: repone stock y registra movimiento `IN` por cada línea.
- Transición inválida → `422` con `{ details: { from, to } }`.

---

## Facturas (`/api/erp/invoices`) — solo admin

| Método | Ruta | Rol | Descripción |
|---|---|---|---|
| GET | `/` | **admin** | Lista facturas **paginado**: `?limit=1..200` (default 50) y `?offset` (default 0). Devuelve `{ items, total }` con orden estable `(number DESC, id DESC)`. |
| GET | `/:id` | **admin** | Factura por id (`404` si no existe). |

```json
{
  "id": 1,
  "orderId": 3,
  "number": 1,
  "subtotalCents": 10000,
  "taxCents": 1600,
  "totalCents": 11600,
  "taxRateBps": 1600,
  "issuedAt": "2026-12-24",
  "createdAt": "2026-12-24T15:01:00.000Z"
}
```

- La factura se emite solo al pasar el pedido a `PAID`.
- `number` viene de `erp_invoice_number_seq` (consecutivo no reutilizable).
- `subtotalCents`, `taxCents`, `totalCents` y `taxRateBps` quedan congelados.
- La vista imprimible/PDF está en el frontend: `/erp/invoices/:id/print`.

---

## Auditoría (`/api/erp/audit`) — solo admin

### `GET /api/erp/audit`

Listado **paginado**: `?limit=1..200` (default 50) y `?offset` (default 0). Devuelve `{ items, total }` con orden estable `(created_at DESC, id DESC)`; `limit=201` → `400`.

```json
{
  "items": [
    {
      "id": 12,
      "userId": 1,
      "action": "ORDER_STATUS",
      "entity": "order",
      "entityId": 3,
      "payloadJson": { "status": "PAID" },
      "createdAt": "2026-12-24T15:01:00.000Z"
    }
  ],
  "total": 1
}
```

Acciones registradas: `LOGIN`, `PRODUCT_CREATE`, `PRODUCT_UPDATE`, `STOCK_ADJUST`, `PRODUCT_ARCHIVE`, `ORDER_CREATE`, `ORDER_STATUS`, `INVOICE_ISSUE`.

---

## Reportes (`/api/erp/reports`) — admin y seller

### `GET /api/erp/reports/summary?from=YYYY-MM-DD&to=YYYY-MM-DD`

Resumen de negocio calculado en SQL (sin cargar listas completas). Fechas inclusivas en zona horaria `Europe/Madrid`; por defecto últimos 30 días terminando hoy; máximo 90 días; `from > to` o fechas inválidas → `400`.

```json
{
  "orders": { "total": 42, "byStatus": { "PENDING": 5, "PAID": 30, "SHIPPED": 7 } },
  "lowStockCount": 3,
  "topProducts": [{ "productId": 1, "name": "Laptop", "qty": 9 }],
  "sales": { "netCents": 1250000, "averageCents": 29762 },
  "daily": [{ "date": "2026-12-01", "netCents": 40000 }]
}
```

- `orders`: pedidos creados en el rango (fechas Madrid convertidas a UTC), agrupados por estado.
- `sales` / `daily`: **solo admin** (se omiten por completo para `seller`). Ventas = suma de `subtotal_cents` de facturas emitidas en el rango (`issued_at`), excluidos pedidos `REFUNDED`. `averageCents = round(netCents / nº facturas)`.
- `topProducts`: 5 productos con más unidades vendidas en facturas del rango (excluye `REFUNDED`), sin importes.
- `lowStockCount`: productos no archivados con `stock <= min_stock`.

---

## Reset de demo (`/api/erp/reset`) — solo admin

| Método | Ruta | Rol | Descripción |
|---|---|---|---|
| POST | `/` | **admin** | Ejecuta `TRUNCATE` + seed (mismo servicio que el cron). |
| GET | `/job-runs` | **admin** | Historial de ejecuciones (`erp_job_runs`). |

Guardrails:

- `NODE_ENV=production` → siempre rechazado (`403`).
- `ALLOW_RESET!=true` → rechazado (`403`).
- Lock transaccional evita dos resets simultáneos (`409`).
- Registra cada ejecución en `erp_job_runs` (`RUNNING` → `SUCCESS`/`FAILED`).
- En el job de cron, `ERP_BACKUP_ENABLED=true` ejecuta `pg_dump --format=custom` antes del reset; si el backup falla no se resetea.
- Si se definen `ERP_RESET_DB_HOST/PORT/NAME`, el job y el workflow de mantenimiento (F2-06) se niegan a resetear si la BD real no es ese destino. El mantenimiento semanal corre en `.github/workflows/demo-maintenance.yml` (backup → restore → conteos → cifrado → reset).

```json
{
  "ok": true,
  "summary": { "users": 2, "products": 5, "orders": 1 }
}
```

---

## Asistente IA (`/api/erp/assistant`) — chat admin y seller; confirm solo admin

### `POST /api/erp/assistant/chat`

Requiere sesión + `X-CSRF-Token`. Cuerpo con los últimos mensajes (1-10) de rol `user` o `assistant`, cada uno de hasta 4000 caracteres:

```json
{ "messages": [{ "role": "user", "content": "¿Qué productos tienen poco stock?" }] }
```

Respuesta `200`:

```json
{
  "reply": "...",
  "proposals": [
    {
      "token": "<payload.firma>",
      "action": "pagar_pedido",
      "arguments": { "orderId": 8 },
      "expiresAt": "2026-12-30T12:05:00.000Z"
    }
  ]
}
```

- Herramientas de lectura: `buscar_productos` (búsqueda por SKU/nombre, máx. 10 resultados) y `listar_pedidos` (id, estado, total y fecha; sin nombre de cliente ni emails). Máximo 4 vueltas de herramientas.
- Herramientas de escritura: `crear_producto` y `pagar_pedido` **solo generan una propuesta firmada** (HMAC-SHA256, 5 min, ligada al usuario autenticado). El chat nunca modifica datos; la propuesta se confirma después con `/confirm`.
- `429 TooManyRequests`: límite de 10 mensajes/min por usuario o 100/día global; incluye `retryAfterSeconds`.
- `503 ServiceUnavailable`: `ASSISTANT_ENABLED!=true`, falta `LLM_API_KEY` o el proveedor no responde (incluye su `429` si agota los reintentos). El ERP arranca y navega igual sin clave. Ante `429`/`5xx` del proveedor el adaptador reintenta hasta 3 veces con backoff exponencial y respeta `Retry-After`. Cada llamada al proveedor tiene timeout (`LLM_TIMEOUT_MS`, default 25 s) y el chat completo un presupuesto (`ASSISTANT_TOTAL_TIMEOUT_MS`, default 90 s) que evita superar el corte de ~120 s de los proxies.
- `400`: DTO inválido (p. ej. más de 10 mensajes o rol no permitido).

### `POST /api/erp/assistant/confirm` — solo admin

Requiere sesión admin + `X-CSRF-Token`:

```json
{ "token": "<payload.firma devuelto en proposals>" }
```

Respuesta `200`:

```json
{ "action": "pagar_pedido", "order": { "id": 8, "status": "PAID" } }
```

- Rechaza firma alterada, caducada, mal formada o argumentos inválidos → `400 InvalidProposal`.
- `seller` u otro usuario distinto del firmado → `403`.
- Confirmar dos veces (o en paralelo) el mismo token devuelve el mismo resultado sin duplicar producto ni factura; si la ejecución falla, el token puede reintentarse.
- `503` si falta el secreto de firma (`ASSISTANT_CONFIRM_SECRET`, fallback `ERP_CSRF_SECRET`/`ERP_JWT_SECRET`).

---

## Rutas del frontend ERP

| Ruta | Acceso | Descripción |
|---|---|---|
| `/erp/login` | Público | Login + credenciales demo si `DEMO_MODE=true`. |
| `/erp` | Autenticado | Dashboard con KPIs y stock bajo. |
| `/erp/products` | Autenticado (mutaciones admin) | Listado, crear/editar/archivar, ajustes IN/OUT, movimientos. |
| `/erp/products/import` | Admin | Importación masiva XLSX/CSV: descarga de plantilla, validación local + contra catálogo, subida como job asíncrono con progreso. |
| `/erp/orders` | Autenticado (transiciones admin) | Crear pedido, detalle y cambios de estado. |
| `/erp/invoices` | Admin (backend) | Listado y detalle de facturas. |
| `/erp/invoices/:id/print` | Admin (backend) | Factura imprimible + descarga PDF (`jsPDF`). |
| `/erp/audit` | Admin (backend) | Auditoría, historial de resets y botón de reset manual. |
| `/erp/assistant` | Autenticado (confirmar solo admin) | Chat del asistente IA: historial en memoria (últimos 10 mensajes), propuestas firmadas con tarjeta Confirmar/Cancelar y datos exactos. |
