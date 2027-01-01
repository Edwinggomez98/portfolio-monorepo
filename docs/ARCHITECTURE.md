# Arquitectura — ERP de demostración

Documento de referencia técnica del ERP del portfolio. La especificación funcional y las reglas de negocio viven en [`../ERP.md`](../ERP.md); la referencia de endpoints en [`API.md`](./API.md).

---

## 1. Principios

- **Monorepo con dos apps separadas**: `frontend/` (Angular 19 + TailwindCSS) y `backend/` (NestJS 10 + TypeORM + PostgreSQL).
- **Arquitectura hexagonal**: el dominio no conoce NestJS, TypeORM ni HTTP. La lógica de negocio vive en casos de uso y se conecta con adaptadores mediante puertos (interfaces + tokens de inyección).
- **Vertical slicing**: el frontend separa el slice público (`public/`: landing, contacto, quote) del privado (`private/`: login y módulo ERP). El backend agrupa por feature (`auth`, `catalog`, `orders`) y monta los controladores en `infrastructure/modules/erp`.
- **Regla de oro**: si una decisión no se puede explicar en una entrevista, no se incluye.

```mermaid
flowchart LR
    UI["Frontend Angular 19<br/>public + private/erp"] -->|HTTP + cookies httpOnly same-origin| API["NestJS API<br/>/api/erp/*"]
    UI -->|HTTP + X-API-Key| PUB["API pública<br/>landing / quote / devices"]
    API --> AUTH["ErpAuthGuard + @Roles"]
    AUTH --> CTRL["Controllers ERP"]
    CTRL --> UC["Casos de uso<br/>Login · Products · Orders"]
    UC --> PORTS["Puertos de salida"]
    PORTS --> REPOS["Adaptadores TypeORM"]
    REPOS --> PG[("PostgreSQL<br/>transacciones ACID")]
    CRON["Job semanal reset-demo<br/>scripts/reset-demo.cron"] --> RESET["ErpResetService<br/>TRUNCATE + seed"]
    RESET --> PG
```

---

## 2. Backend

```text
backend/src/
├─ domain/                       # Sin dependencias de framework/ORM
│  ├─ models/                    # user, product, inventory-move, order, invoice
│  └─ exceptions/                # InsufficientStockError, InvalidOrderTransitionError, ...
├─ application/
│  ├─ ports/output/              # Interfaces + tokens: repositorios, hasher, tokens, auditoría
│  └─ use-cases/
│     ├─ auth/login.use-case.ts
│     ├─ catalog/products.use-case.ts
│     └─ orders/orders.use-case.ts
├─ infrastructure/
│  ├─ adapters/output/
│  │  ├─ persistence/entities/   # Entidades TypeORM (tablas erp_*)
│  │  ├─ persistence/repositories/ # Implementaciones de los puertos
│  │  └─ security/               # BcryptPasswordHasher, JwtAccessTokenService
│  ├─ config/erp.config.ts       # Lectura de env (DEMO_MODE, ERP_JWT_SECRET, ...)
│  ├─ guards/                    # ApiKeyGuard global, ErpAuthGuard, @Roles, @CurrentUser
│  ├─ modules/erp/               # Controllers, ErpResetService, ErpDomainErrorFilter
│  └─ modules/devices, saved-quotes
├─ jobs/reset-demo.job.ts        # Entrypoint del cron (reutiliza ErpResetService)
└─ migrations/
```

### Reglas de dependencia

- `domain/` no importa `@nestjs/*` ni `typeorm`.
- `application/` solo depende de `domain/` y de sus puertos.
- Las entidades ORM y los repositorios concretos viven en `infrastructure/adapters/output/persistence`.
- Los controladores traducen HTTP ↔ casos de uso. Los errores de dominio se traducen a HTTP en `ErpDomainErrorFilter`:
  - stock insuficiente → `409 Conflict` con `details { productId, requested, available }`
  - transición inválida → `422 Unprocessable Entity` con `details { from, to }`
  - no encontrado → `404`
  - conflicto (SKU duplicado / factura duplicada) → `409`
  - fuera de rol → `403`

### Doble autenticación

1. **API pública** (`/api/devices`, `/api/saved-quotes`, health...): `ApiKeyGuard` global exige `X-API-Key` (comparación en tiempo constante).
2. **ERP** (`/api/erp/*`): el guard global exime explícitamente ese prefijo; cada controller aplica `ErpAuthGuard` con JWT propio (`ERP_JWT_SECRET`) y `@Roles('admin')` donde corresponde. Así el ERP no depende de la API key de la landing y el token del ERP no sirve para otras rutas.

### Modelo de datos

```mermaid
erDiagram
    ERP_USERS ||--o{ ERP_AUDIT_LOG : genera
    ERP_USERS ||--o{ ERP_ORDERS : crea
    ERP_USERS ||--o{ ERP_INVENTORY_MOVES : registra
    ERP_PRODUCTS ||--o{ ERP_INVENTORY_MOVES : tiene
    ERP_PRODUCTS ||--o{ ERP_ORDER_ITEMS : vendido_en
    ERP_ORDERS ||--|{ ERP_ORDER_ITEMS : contiene
    ERP_ORDERS ||--o| ERP_INVOICES : factura

    ERP_PRODUCTS {
      int id PK
      varchar sku UK
      int price_cents
      int stock
      int min_stock
      timestamp archived_at
    }
    ERP_INVENTORY_MOVES {
      int id PK
      int product_id FK
      varchar type "IN | OUT"
      int qty
      varchar reason
      int ref_order_id
      int created_by FK
    }
    ERP_ORDERS {
      int id PK
      varchar customer_name
      varchar status
      int total_cents
      int created_by FK
    }
    ERP_ORDER_ITEMS {
      int id PK
      int order_id FK
      int product_id FK
      int qty
      int unit_price_cents
      int line_total_cents
    }
    ERP_INVOICES {
      int id PK
      int order_id FK "UNIQUE"
      int number UK
      int subtotal_cents
      int tax_cents
      int total_cents
      int tax_rate_bps
    }
```

Decisiones concretas:

- Dinero siempre en **centavos enteros** (`price_cents`, `total_cents`, ...). Impuesto en **basis points** (`1600` = 16%) y redondeo con `Math.round`.
- `order_items.unit_price_cents` y `invoices.*` son **snapshots**: cambiar el precio de un producto no altera pedidos ni facturas pasadas.
- `invoices.order_id` es `UNIQUE` y `invoices.number` sale de la secuencia `erp_invoice_number_seq`; no se reutiliza.
- `erp_inventory_moves` es un **libro mayor inmutable**: solo `INSERT`, nunca `UPDATE`/`DELETE`.
- Productos nunca se borran físicamente: `DELETE /erp/products/:id` marca `archived_at` (soft delete).
- `erp_audit_log` registra login, creación/edición/archivo de productos, ajustes de stock, creación de pedidos, cambios de estado y emisión de factura.

---

## 3. Flujos críticos

### 3.1 Crear pedido y descontar stock (atómico)

`TypeOrmOrderRepository.createAtomically` abre una única transacción:

1. Agrupa líneas duplicadas por producto.
2. Bloquea las filas de producto con `SELECT ... FOR UPDATE`, en orden ascendente de `id` (evita deadlocks).
3. Valida que el producto exista, no esté archivado y tenga `stock >= qty`. Si no, lanza `InsufficientStockError` → rollback y `409`.
4. Inserta `erp_orders` con estado `PENDING` y snapshot de totales.
5. Descuenta `erp_products.stock` e inserta un movimiento `OUT` por línea con `ref_order_id` y `created_by`.
6. Inserta `erp_order_items` con `unit_price_cents` copiado.
7. Commit. Si cualquier paso falla, todo se revierte.

Dos compradores concurrentes no pueden vender la misma unidad porque el segundo espera el lock de fila y ve el stock ya descontado.

### 3.2 Máquina de estados y emisión de factura atómica

```text
PENDING ──► PAID ──► SHIPPED
   │           └────► REFUNDED
   └────────► CANCELLED
```

`TypeOrmOrderRepository.updateStatus` también es una única transacción:

1. Bloquea el pedido (`SELECT ... FOR UPDATE`).
2. Valida la transición con `canTransition`; inválida → `422`.
3. `PENDING → CANCELLED`: repone stock de cada línea (`UPDATE stock = stock + qty`) e inserta movimientos `IN` con `ref_order_id` y actor.
4. `PENDING → PAID`: crea la factura con el siguiente `nextval('erp_invoice_number_seq')` y totales congelados **dentro de la misma transacción**. Si la factura falla, el pedido no queda `PAID`.
5. Actualiza estado y hace commit.

La factura solo se consulta por `/erp/invoices` (listado/detalle) o `/erp/orders/:id/invoice`, ambas solo `admin`.

### 3.3 Ajustes manuales de inventario

`POST /erp/products/:id/stock` (admin) admite `type: IN | OUT`, `qty > 0` y `reason`. En una transacción bloquea el producto, valida stock si es `OUT`, actualiza `stock` e inserta el movimiento correspondiente con el usuario autenticado. El frontend expone este flujo desde el botón **Stock** de cada producto.

La creación de producto (`POST /erp/products`) registra el stock inicial como movimiento `IN` con `created_by` igual al usuario autenticado (nunca 0), en la misma transacción que crea el producto.

### 3.4 Reset semanal de demo

- `ErpResetService.reset()`:
  1. Aplica guardrails: rechaza si `NODE_ENV=production` o si `ALLOW_RESET!=true`.
  2. Registra una fila `RUNNING` en `erp_job_runs`.
  3. Toma `pg_try_advisory_xact_lock` para evitar ejecuciones solapadas.
  4. Hace `TRUNCATE TABLE ... RESTART IDENTITY CASCADE` tabla por tabla (nunca `DROP DATABASE`) y reinicia la secuencia de facturas.
  5. Re-siembra usuarios (`admin` + `seller`), 5 productos, movimientos `IN` iniciales y un pedido `PENDING` de ejemplo **con su stock descontado y su movimiento `OUT`**.
  6. Marca `SUCCESS` o `FAILED` con `finished_at` y `error`.
- `src/jobs/reset-demo.job.ts`: entrypoint del cron (`backend/scripts/reset-demo.cron`, domingo 03:00; `NODE_ENV=demo` y `DB_SYNCHRONIZE=false`). Reutiliza `ErpResetService` y aplica los mismos guardrails antes de cargar Nest/DB. Si `ERP_BACKUP_ENABLED=true`, `src/jobs/backup-demo.ts` ejecuta `pg_dump --format=custom` por conexión directa antes del reset (si falla, el reset se aborta). El `job_runs` se conserva entre resets como historial.
- `.github/workflows/demo-maintenance.yml` (F2-06): backup → restore en Postgres temporal → comparación de conteos → cifrado → artefacto (30 días) → reset con environment protegido. Helpers y guardrails en `src/jobs/backup-helpers.ts`.
- `render.yaml` (F2-07): dos servicios web Node — `portfolio-api` (Starter, producción) y `portfolio-api-staging` (free, rama de Neon propia). Variables fijas (`NODE_ENV=production`, `DB_SSL`, `CORS_ALLOW_VERCEL`, `ERP_AUTH_BEARER_ENABLED=false`, `ALLOW_RESET=false`, `DB_SYNCHRONIZE=false`) y secretos/URLs con `sync: false` (se rellenan en el panel). `frontend/vercel.json` separa `/api/erp/:path*` por host: el host de producción va a la API de producción y cualquier otro host (preview/staging) a la API de staging; `npm run verify:iac` lo valida sin red.
- `scripts/reset-demo.ts` (`npm run erp:reset`) usa el mismo entrypoint en desarrollo vía `ts-node`.
- La UI de **Audit** (admin) muestra el historial de `erp_job_runs` y permite disparar el reset manualmente.

---

## 4. Frontend

```text
frontend/src/
├─ public/                           # Slice público (landing, contacto, quote)
├─ private/
│  ├─ application/erp/
│  │  ├─ login/                      # Login + credenciales demo (solo DEMO_MODE=true)
│  │  ├─ layout/                     # Shell con navegación por rol y dark mode
│  │  ├─ dashboard/                  # KPIs: productos, stock bajo, pedidos, facturas
│  │  ├─ products/                   # CRUD, archivo lógico, stock IN/OUT, movimientos
│  │  ├─ orders/                     # Creación de pedido y transiciones de estado
│  │  ├─ invoices/                   # Listado admin + vista imprimible/PDF
│  │  └─ audit/                      # Auditoría + historial de resets
│  ├─ domain/models/erp.model.ts     # Tipos del dominio (sin Angular)
│  └─ infrastructure/
│     ├─ http/erp-auth.guard.ts      # Protección de rutas (UX; el backend manda)
│     └─ services/                   # Clientes HTTP del ERP
└─ shared/                           # Pipes (cents), interceptores, tema, UI común
```

- Login con email o usuario: `TypeOrmUserRepository.findByLogin` busca por email completo o por la parte local (`admin`, `seller`).
- Estado con **Angular Signals**; formularios con `FormsModule`; HTTP con `HttpClient` y cookies httpOnly same-origin (sin tokens en `localStorage`; `withXsrfConfiguration` añade `X-CSRF-Token`).
- La factura imprimible (`/erp/invoices/:id/print`) carga factura + pedido, oculta la barra de acciones con `print:hidden` y ofrece `window.print()` y descarga PDF con `jsPDF` (import dinámico para no cargarlo en el bundle inicial).
- El frontend nunca decide permisos: oculta acciones por rol por UX, pero el backend valida rol y propiedad en cada request.

---

## 5. Seguridad

| Riesgo | Mitigación implementada |
|---|---|
| Credenciales hardcodeadas | Se leen de `.env` (`DEMO_PASSWORD`, `ERP_JWT_SECRET`); nunca en código. `.env` ignorado por git. |
| Contraseñas en texto plano | `bcryptjs` (hash en `erp_users.password_hash`), incluidos usuarios demo. |
| SQL injection | TypeORM + consultas parametrizadas (`$1`, `$2`), sin concatenar input. |
| JWT sin expiración | `ERP_JWT_SECRET` obligatorio; access de 15 min (`__Host-erp_access`, httpOnly) + refresh rotativo de 7 días (`__Secure-erp_refresh`) con hash SHA-256 en `erp_sessions`, `iss`/`aud` verificados y revocación por reutilización. |
| Rutas sin autorización | `ErpAuthGuard` + `@Roles('admin')` en productos mutables, transiciones, facturas, auditoría y reset. |
| Fuerza bruta en login | `@Throttle` 10 req/min por IP + límite de 30 req/min por cuenta normalizada + `ThrottlerGuard` global 60 req/min. |
| CSRF | `ErpCsrfGuard` en POST/PATCH/PUT/DELETE de `/api/erp/*`: `Origin` exacto de `CORS_ORIGIN` + `X-CSRF-Token` = `HMAC-SHA256(ERP_CSRF_SECRET, sid)` (timing-safe). |
| IP real tras proxy | `trust proxy` por número de saltos (`TRUST_PROXY_HOPS`), nunca `true`. |
| CORS abierto | Lista blanca explícita `CORS_ORIGIN` (y previews `*.vercel.app` solo si `CORS_ALLOW_VERCEL=true`). |
| `DROP DATABASE` accidental | El reset solo hace `TRUNCATE` + seed; guardrails en servicio y job. |
| Secretos en logs | Logger de Nest y auditoría no registran tokens, cookies ni contraseñas. |
| Demo expuesta en producción | `/api/erp/auth/demo-credentials` solo devuelve datos si `DEMO_MODE=true` y `DEMO_PASSWORD` está definido; el login no renderiza el bloque si `demoMode=false`. |

Notas de evolución: el access token vive solo en la cookie httpOnly (15 min) y el refresh rota en cada uso; en producción (`NODE_ENV=production`) las cookies llevan `Secure`, prefijos `__Host-`/`__Secure-` y `Bearer` queda deshabilitado (`ERP_AUTH_BEARER_ENABLED=false`). Claves legacy: al arrancar, el frontend borra una vez las claves `erp_*` antiguas de `localStorage`. El usuario `seller` no ve finanzas, auditoría ni facturas.

---

## 6. Verificación

`npm run verify:erp` compila el backend y ejecuta `scripts/verify-erp.js` contra **pg-mem** (Postgres en memoria) sin Docker:

- 55 checks: reset idempotente, guardrails (servicio y job compilado), login admin/seller, `403` por rol en productos/facturas/auditoría/transiciones, normalización/validación de DTOs, alta con movimiento `IN` del usuario real, ajustes `IN/OUT` y `409` sin stock, pedido atómico, movimientos `OUT`, máquina de estados, factura consecutiva con impuestos congelados, cancelación repone stock, archivo lógico, auditoría y rate limit `429`.

Los endpoints también se pueden explorar con Swagger en `http://localhost:3000/api/docs` en desarrollo.

---

## 7. Preguntas de entrevista (respuestas cortas)

1. **¿Cómo evitas sobreventa concurrente?** `SELECT ... FOR UPDATE` sobre producto dentro de una transacción, validación y descuento en la misma transacción; si falla hay rollback.
2. **¿Por qué centavos enteros?** Evita errores de coma flotante en dinero; impuestos en basis points y redondeo explícito.
3. **¿Qué pasa con una factura si cambia el precio?** Nada: `order_items.unit_price_cents` y los totales de `invoices` son snapshots congelados al emitir.
4. **¿Cómo proteges rutas admin?** En backend con `ErpAuthGuard` + `@Roles('admin')`; el frontend solo oculta UI.
5. **¿Por qué `TRUNCATE` + seed y no `DROP DATABASE`?** Mantiene esquema/migraciones y secuencias controladas, es idempotente y no rompe la demo en caliente.
6. **¿Cómo garantizas que el reset no corra en producción?** Doble guardrail (`NODE_ENV=production` bloquea siempre; además exige `ALLOW_RESET=true`) tanto en `ErpResetService` como antes de cargar Nest en el job.
7. **¿Dónde viven las credenciales demo?** En variables de entorno; el repositorio solo tiene `.env.example` y el login las muestra únicamente con `DEMO_MODE=true`.
8. **¿Qué pasa si dos usuarios compran el último ítem?** El segundo espera el lock, lee stock 0 y recibe `409 Conflict` con detalle `requested/available`.
9. **¿Cómo auditas quién emitió una factura?** La transición a `PAID` registra `ORDER_STATUS` e `INVOICE_ISSUE` con el `userId` del admin autenticado en `erp_audit_log`.
10. **¿Siguiente iteración?** Pruebas unitarias y e2e, backup verificado, paginación de pedidos/facturas/auditoría y métricas/reportes.

---

Ver también: [`../ERP.md`](../ERP.md) · [`API.md`](./API.md)
