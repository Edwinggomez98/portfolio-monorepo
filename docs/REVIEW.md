# REVIEW.md — Review del ERP (2026-12-26)

> Notas de revisión: qué tiene, qué falla, qué le falta. Basada en código real,
> no solo en la doc. Verificación ejecutada: `npm run verify:erp` → 69/69 OK.
> Referencia de diseño: [`ERP.md`](../ERP.md). Reliability: [`RELIABILITY.md`](./RELIABILITY.md).

---

## 1. Resumen

ERP de demostración dentro del portfolio — Angular 19 + NestJS + TypeORM +
PostgreSQL, arquitectura hexagonal. Módulos: auth/RBAC, productos/inventario,
pedidos, facturación, auditoría (outbox + BullMQ), reset de demo, health.

| Verificación | Resultado |
|---|---|
| `npm run verify:erp` (pg-mem, e2e) | ✅ 69/69 checks |
| Build backend (`npm run build:backend`) | ✅ |
| Build frontend (`npm run build:frontend`) | ❌ falla (ver §3.1) |

## 2. Lo que tiene (y está bien)

- **Concurrencia real:** `createAtomically` bloquea todos los productos en un
  solo `SELECT ... FOR UPDATE` ordenado por id (anti-deadlock), valida stock,
  inserta movimientos/ítems en batch, todo en una transacción. `409` si no hay
  stock. Cancelación repone stock con movimientos `IN` trazables.
- **Facturación correcta:** emitida solo en `PENDING→PAID`, en la misma
  transacción con fila del pedido bloqueada, numeración por secuencia SQL
  (`erp_invoice_number_seq`), totales congelados, snapshot de precio por ítem.
- **Máquina de estados** explícita (`domain/models/order.model.ts`), transición
  inválida → `422` con detalle.
- **Idempotencia HTTP** (`Idempotency-Key` en `POST /orders`) race-safe vía PK
  unique, guardada dentro de la misma transacción del pedido.
- **Auditoría con transactional outbox + relay a BullMQ** (fallback a cola en
  memoria sin Redis), idempotente por `event_id`. Patrón bien implementado;
  los eventos de negocio (`ORDER_CREATE`, `ORDER_STATUS`, `INVOICE_ISSUE`) se
  insertan en el outbox dentro de la transacción → cero pérdida.
- **Seguridad sólida:** JWT propio del ERP (`ERP_JWT_SECRET`, 1h), RBAC
  verificado en backend (`@Roles` + `ErpAuthGuard`), API-key con comparación
  timing-safe, CORS con allowlist (incluye previews de Vercel), helmet,
  throttler, bcrypt, credenciales demo solo desde env con `DEMO_MODE`.
- **Reset de demo** con guardrails (`NODE_ENV=production` / `ALLOW_RESET`),
  `pg_try_advisory_xact_lock` (409 si hay otro reset), `TRUNCATE`+seed
  idempotente, historial en `erp_job_runs`, backup `pg_dump --format=custom`
  previo que aborta el reset si falla.
- **Operación:** healthcheck liveness público (`/erp/health/live`), reporte de
  redundancia con score (`/erp/health/redundancy`, admin), paginación de
  productos + `summary` SQL para el dashboard, pool/timeout de DB
  configurables, migraciones versionadas con `migrationsRun`.
- **Frontend:** RBAC reflejado en la UI (nav admin-only), skeleton loaders,
  cold-start con `wake` + mensajes rotativos, factura imprimible + PDF (jsPDF).

## 3. Fallas y riesgos

### 3.1 🔴 Build de producción del frontend está roto (bug activo)

`environment.prod.ts` no existe en el repo porque solo lo genera
`frontend/scripts/set-env.js` (corre en `prestart` / `build:prod`, no en
`build`). `angular.json` lo exige como fileReplacement:

```
The src\environments\environment.prod.ts path in file replacements does not exist.
```

Riesgo: cualquier CI/plataforma que corra `ng build` a secas falla.
Fix sugerido: commitear un placeholder de `environment.prod.ts` o quitar el
fileReplacement y leer config en runtime.

### 3.2 🟠 Token JWT en `localStorage`

Vulnerable a XSS. La doc lo admite, pero es la brecha #1 restante. El fix
correcto es cookie httpOnly + refresh token.

### 3.3 🟠 JWT sin `issuer`/`audience`, sin refresh token

TTL 1h; cualquier token firmado con el secreto vale para todo el ERP. No hay
revocación ni rotación.

### 3.4 🟡 Endpoints sin paginar

`GET /erp/orders`, `/erp/invoices` y `/erp/audit` devuelven hasta 200 filas
planas (`take: 200`), sin paginación ni `{items, total}` como productos. Es
inconsistente con la apuesta de rendimiento que la doc describe.

### 3.5 🟡 `ErpIdempotencyService` es código muerto

La lógica de idempotencia vive inline en `TypeOrmOrderRepository`. El servicio
existe, está inyectado en el módulo y documentado en RELIABILITY.md, pero nadie
lo usa. Eliminarlo o conectarlo.

### 3.6 🟡 Doc desincronizada

- `ERP.md` dice "55 checks" en §8 y en el estado final; son 69 (README bien).
- `docs/erp.md` es un blueprint antiguo (multi-tenant, warehouses, UUIDs) que
  no corresponde al código real y nadie lo referencia. Eliminarlo o marcarlo
  como "diseño futuro" para no confundir a un reclutador.

### 3.7 🟡 Sin CI ni lint config

No existe `.github/` (el roadmap lo menciona) y el backend no tiene config de
eslint/prettier aunque el script `lint` apunta a ellas.

### 3.8 🟡 Sin tests unitarios

No hay specs de Jest ni Jasmine; todo depende de `verify-erp` contra pg-mem.
Funciona, pero es un único punto de verificación.

### 3.9 ⚪ Menores

- Rate limit por IP: con N réplicas el límite efectivo se multiplica
  (RELIABILITY.md ya lo admite; el fix real es Redis storage en el throttler).
- `Order.findAll()` hace 2 queries (pedidos + items) — OK, pero podría ser un
  join; `findPage` de productos está mejor resuelto.
- El worker de BullMQ corre en el mismo proceso del API (in-process). Con 1
  réplica está bien; separarlo sería mejora de arquitectura.

## 4. Lo que falta (checklist ERP.md §11 pendiente)

- Demo en vivo desplegada + URL en el README.
- GIF/video (60–90 s) del flujo login → producto → venta → factura.
- CI/CD (GitHub Actions: lint + verify:erp + builds).
- Reportes de ventas / productos top / stock bajo mínimo (roadmap §14).
- Refresh token / cookies httpOnly (roadmap de seguridad).

## 5. Prioridad sugerida

1. **Arreglar build frontend** (único bug activo, §3.1).
2. Purgar o conectar `ErpIdempotencyService` (§3.5).
3. Actualizar "55 → 69" en `ERP.md` y decidir destino de `docs/erp.md` (§3.6).
4. Paginar orders/invoices/audit (§3.4).
5. Workflow mínimo de GitHub Actions con `verify:erp` (§3.7).

## 6. Review visual (2026-12-26)

Revisión con navegador real (Chromium headless) contra `ng serve` + backend
local con Docker (Postgres + Redis). Desktop 1280px y mobile 390×844.

### 6.1 Desktop — ✅ sin problemas visuales

| Vista | Resultado |
|---|---|
| Landing (hero, slider, secciones) | ✅ Coherente, tipografía y espaciado correctos |
| ERP login (con autocompletado demo) | ✅ Limpio, credenciales visibles con DEMO_MODE |
| Dashboard | ✅ KPIs, low stock, órdenes recientes correctos |
| Products | ✅ Tabla completa, acciones visibles |
| Orders / transición Mark PAID | ✅ Funciona: PENDING → PAID emite factura |
| Invoices | ✅ Factura #1 con subtotal/IVA/total congelados |
| Factura imprimible `/erp/invoices/1/print` | ✅ Excelente: cabecera, items, totales, botones PDF/Print |
| Dark mode (toggle en layout) | ✅ Transición y contraste correctos |
| Audit (log + job_runs + botón reset) | ✅ Correcto |

### 6.2 Mobile (390px) — 🟠 1 hallazgo real

| Vista | Resultado |
|---|---|
| Landing hero | ✅ Legible, CTA táctiles |
| Login ERP | ✅ Formulario usable |
| Dashboard | ✅ Cards apiladas, nav horizontal scroll OK |
| **Products / Orders / Invoices / Audit (tablas)** | 🟠 **Columnas finales cortadas sin scroll horizontal accesible** |

**Hallazgo (V-1) — RETIRADO, era un falso positivo:** las tablas del ERP **sí**
tienen scroll horizontal funcional (`card overflow-x-auto p-0`, wrapper 356px,
tabla 614px, `canScroll: true` en las 4 vistas). La primera medición tomó el
nav móvil del layout como contenedor de la tabla por un selector demasiado
genérico. No requiere fix.

### 6.3 Menores visuales

- El 404 de consola en la landing era la imagen `/assets/finanzas (2).png` del
  slider con `loading="lazy"` en el primer render (flash gris). **FIXED:** el
  slide activo inicial ahora carga `eager` (proyectos-slider.component.html).
- En las miniaturas del slider el texto superpuesto se lee mal sobre fondos
  claros (faltaría un overlay/scrim más oscuro). Pendiente.

### 6.4 Console

- 1 solo error repetido en todas las páginas: el 404 de la imagen del slider
  (mitigado con eager-load del slide inicial; ver 6.3).
- Cero errores de JS, cero peticiones fallidas en el ERP. El flujo completo
  login → productos → pedido PAID → factura → PDF funciona end-to-end.

---

## 7. Fixes aplicados (2026-12-26)

| # | Fix | Archivos |
|---|---|---|
| 1 | **Build frontend roto:** placeholder commiteado de `environment.prod.ts` + gitignore ajustado (`!environment.prod.ts`) para que `ng build` no falle si `set-env.js` no corrió | `frontend/src/environments/environment.prod.ts`, `.gitignore` |
| 2 | **Código muerto eliminado:** `ErpIdempotencyService` no estaba inyectado ni usado (la lógica real vive inline en `TypeOrmOrderRepository`) | `backend/.../erp-idempotency.service.ts` (borrado) |
| 3 | **Doc sincronizada:** "55 checks" → "69 checks" en `ERP.md` §8 y estado final | `ERP.md` |
| 4 | **`docs/erp.md` obsoleto:** banner de advertencia que lo marca como blueprint pre-implementación y redirige a `ERP.md`/`ARCHITECTURE.md`/`API.md` | `docs/erp.md` |
| 5 | **Flash gris del slider:** slide inicial con `loading="eager"` | `projects-slider.component.html` |
| 6 | **Favicon 404:** no existía; generado a partir del asset del slider y servido OK (consola 100% limpia) | `frontend/public/favicon.ico` |
| — | **V-1 retirado:** las tablas ya tienen scroll horizontal correcto (falso positivo del probe) | — |

### Verificación post-fix

- `npm run build:frontend` → ✅ compila (antes fallaba por `environment.prod.ts`).
- `npm run verify:erp` → ✅ 69/69 (tras borrar el servicio muerto).
- Review visual re-check → ✅ consola **0 errores**, tablas mobile scrolleables
  (ACTIONS accesible con scroll horizontal), slider carga al primer render.

Pendientes no aplicados en esta pasada (requieren decisión de diseño/infra):
JWT en cookie httpOnly + refresh, paginación de orders/invoices/audit,
CI con GitHub Actions, tests unitarios.
