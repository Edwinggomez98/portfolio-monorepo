# API — ERP de demostración

Base URL local: `http://localhost:3000/api`

Documentación interactiva (desarrollo): `http://localhost:3000/api/docs` (Swagger UI generada con `@nestjs/swagger`).

---

## Autenticación

| Tipo | Header | Uso |
|---|---|---|
| API key | `X-API-Key: <API_KEY>` | Rutas del portfolio fuera de `/api/erp` (devices, saved-quotes, etc.). |
| JWT del ERP | `Authorization: Bearer <accessToken>` | Todas las rutas `/api/erp/*` excepto login y credenciales demo. |

> El prefijo `/api/erp` está exento del `ApiKeyGuard` global porque el ERP tiene su propia auth JWT. No requiere `X-API-Key`.

Los roles son `admin` y `seller`. El backend valida el rol en cada request con `@Roles('admin')` donde aplica; el frontend solo oculta acciones como UX.

### Errores comunes

| Status | Cuándo |
|---|---|
| `400 Bad Request` | DTO inválido (`class-validator`, campos desconocidos rechazados por `forbidNonWhitelisted`). |
| `401 Unauthorized` | Falta token, token expirado/inválido o credenciales incorrectas. |
| `403 Forbidden` | Rol insuficiente (p. ej. seller en facturas/auditoría/transiciones). |
| `404 Not Found` | Producto, pedido o factura inexistente. |
| `409 Conflict` | Stock insuficiente (`details: { productId, requested, available }`), SKU duplicado o factura duplicada. |
| `422 Unprocessable Entity` | Transición de estado inválida (`details: { from, to }`). |
| `429 Too Many Requests` | Rate limit: login 10 req/min; global 60 req/min. |

Formato típico de error de dominio:

```json
{
  "statusCode": 409,
  "error": "InsufficientStock",
  "message": "Stock insuficiente para producto 1: solicitado 99, disponible 7",
  "details": { "productId": 1, "requested": 99, "available": 7 }
}
```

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

`instanceId` cambia en cada arranque del backend: el frontend lo guarda al
hacer login y lo compara en el arranque de la app y en las navegaciones para
detectar un reinicio/redeploy y re-validar el token contra `/erp/auth/me`.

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

### `POST /api/erp/auth/login` — Público · 10 req/min

Acepta email completo o usuario (parte local del email, p. ej. `admin` o `seller`).

```bash
curl -X POST http://localhost:3000/api/erp/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin","password":"j3kl12j53425o"}'
```

```json
{
  "accessToken": "<jwt>",
  "role": "admin",
  "email": "admin@erp.demo",
  "demoMode": true
}
```

### `GET /api/erp/auth/me` — Autenticado

Devuelve `{ id, email, role }` del token actual. Es el **auth check** del
frontend: el guard de rutas del ERP lo llama en cada navegación protegida y,
si responde `401` (token expirado o backend reiniciado con otra config), el
frontend **limpia el token** (`erp_access_token`, `erp_user`,
`erp_backend_instance`) y redirige a `/erp/login?reason=session_expired`.
Lo mismo hace el interceptor `erpUnauthorizedInterceptor` ante cualquier `401`
de `/api/erp/*` (excluyendo los endpoints públicos de auth y `/me`):
la sesión inválida nunca queda guardada en el navegador.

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
curl -X POST http://localhost:3000/api/erp/products \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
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
curl -X POST http://localhost:3000/api/erp/products/1/stock \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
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
| GET | `/` | admin, seller | Lista pedidos con sus líneas. |
| GET | `/:id` | admin, seller | Detalle de pedido con líneas. |
| POST | `/` | admin, seller | Crea pedido `PENDING` y descuenta stock atómicamente. Acepta `Idempotency-Key`: un reintento con la misma clave devuelve el mismo pedido sin descontar stock dos veces. |
| POST | `/:id/status` | **admin** | Transición de estado; `PENDING→PAID` emite factura. |
| GET | `/:id/invoice` | **admin** | Factura del pedido (`null` si aún no emitida). |

### Crear pedido

```bash
curl -X POST http://localhost:3000/api/erp/orders \
  -H "Authorization: Bearer $SELLER_TOKEN" \
  -H "Content-Type: application/json" \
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
curl -X POST http://localhost:3000/api/erp/orders/3/status \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"status":"PAID"}'
```

- `PENDING → PAID`: emite factura con número consecutivo dentro de la misma transacción.
- `PENDING → CANCELLED`: repone stock y registra movimiento `IN` por cada línea.
- Transición inválida → `422` con `{ details: { from, to } }`.

---

## Facturas (`/api/erp/invoices`) — solo admin

| Método | Ruta | Rol | Descripción |
|---|---|---|---|
| GET | `/` | **admin** | Lista facturas (número descendente). |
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

Devuelve las últimas entradas de `erp_audit_log`:

```json
[
  {
    "id": 12,
    "userId": 1,
    "action": "ORDER_STATUS",
    "entity": "order",
    "entityId": 3,
    "payloadJson": { "status": "PAID" },
    "createdAt": "2026-12-24T15:01:00.000Z"
  }
]
```

Acciones registradas: `LOGIN`, `PRODUCT_CREATE`, `PRODUCT_UPDATE`, `STOCK_ADJUST`, `PRODUCT_ARCHIVE`, `ORDER_CREATE`, `ORDER_STATUS`, `INVOICE_ISSUE`.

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

```json
{
  "ok": true,
  "summary": { "users": 2, "products": 5, "orders": 1 }
}
```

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
