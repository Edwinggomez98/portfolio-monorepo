# PLAN_REFORMA_ERP

> Fecha: 2026-12-30 · Base: commit `f975583` · Ejecutor: DeepSeek V4.1 Flash
> Alcance: demo de portafolio con criterio empresarial. 1 tenant, 10–50 usuarios concurrentes, España/EUR/es, 0–50 €/mes, 1 persona.
> `[REVISIÓN HUMANA]` = no continuar sin aprobación. No se inspeccionaron los paneles de Render, Vercel, Neon ni Upstash.

## 1. Resumen Ejecutivo

El ERP funciona: compila, pasa 94 checks y tiene buen diseño transaccional. Pero esos checks usan `pg-mem`, y contra Postgres y Redis reales aparecen fallos que no detectan: **la auditoría de pedidos no se registra con Redis activo** y los reintentos concurrentes con la misma `Idempotency-Key` devuelven 500. Además, el JWT vive en `localStorage` y no hay CI, tests unitarios ni trazas.

**Visión:** el mismo monolito modular y el mismo stack, verificados contra infraestructura real, con sesión segura, operación observable y UI accesible.

**Tres apuestas:**

1. **Probar contra Postgres y Redis reales en CI** antes de cambiar nada más.
2. **Sesión same-origin:** proxy de Vercel, cookies httpOnly, CSRF y refresh rotativo.
3. **Recuperación demostrable, no HA simulada:** backup restaurado cada semana, colas que se reanudan y SLO medidos.

## 2. Diagnóstico Actual

### 2.1 Inventario

| Módulo | Estado | Dependencias críticas |
|---|---|---|
| Auth/RBAC | JWT 1 h, roles `admin`/`seller` | `ERP_JWT_SECRET`, Postgres |
| Productos/Importación | Paginado; importa hasta 100.000 filas | Postgres, BullMQ |
| Pedidos/Facturas | Transacción con `FOR UPDATE`, factura atómica | Postgres |
| Auditoría | Outbox → BullMQ → `erp_audit_log` | Postgres, Redis |
| Reset/Backup | `TRUNCATE` + seed, `pg_dump` opcional | Cron externo |
| Landing, `devices`, `saved-quotes` | **Intocables**: solo rate limit y tests de contrato | Postgres, `X-API-Key` |

Flujo crítico: login → pedido (stock + outbox) → `PAID` (factura) → auditoría.

### 2.2 Hallazgos

Evidencia: **R** = reproducido contra Postgres 16/Redis 7; **C** = leído en código; **D** = documentación del proveedor.

| ID | Hallazgo | Ev. | Severidad |
|---|---|---|---|
| H1 | Con Redis, el relay falla con `Custom Id cannot contain :` (`newEventId` usa `:`). El outbox queda bloqueado | R | Crítica |
| H2 | JWT en `localStorage`, sin `iss`/`aud` ni revocación | C | Crítica |
| H3 | 6 POST simultáneos con la misma clave: un 201 y cinco 500. No duplica el pedido, pero consulta dentro de una transacción abortada. El frontend nunca envía la clave | R/C | Alta |
| H4 | En una BD nueva con `NODE_ENV=production`, `/api/devices` da 500: `devices` y `saved_quotes` no tienen migración | R | Alta |
| H5 | `synchronize` se activa si `NODE_ENV≠production`; el cron de reset usa `development`, así que puede alterar el esquema de la demo | C | Alta |
| H6 | Importación: al fallar marca `FAILED` y el reintento sale sin hacer nada; cada chunk es una transacción, así que `all_or_nothing` puede quedar a medias | C | Alta |
| H7 | `environment.ts` está versionado con una API key igual a la de `backend/.env` | C | Alta |
| H8 | Sin `trust proxy`: tras un proxy, el rate limit puede agrupar a todos los usuarios en una IP | C | Alta |
| H9 | Sin CI, configuración ESLint ni specs | C | Alta |
| H10 | El outbox consulta cada 2 s e impide que Neon se suspenda; BullMQ consulta Redis en reposo cada 5 s | C/D | Media |
| H11 | Si `queue.add` falla tras el commit, la importación queda `PENDING` para siempre | C | Media |
| H12 | Pedidos, facturas y auditoría limitados a 200 filas; los KPI del dashboard cuentan esa lista | C | Media |
| H13 | `validateSession()` cierra sesión ante cualquier error, incluido un cold start | C | Media |
| H14 | Labels sin `for`, modales sin `role="dialog"`, `text-gray-400` sobre blanco (2,54:1) | C | Media |
| H15 | Sin `enableShutdownHooks`: un SIGTERM no cierra worker ni cola | C | Media |
| H16 | ERP en USD, `en-US` y 16 %; el objetivo es EUR, `es-ES` y 21 % | C | Baja |

**SPOF aceptados:** una instancia de API, un Postgres y un Redis. Eliminarlos no cabe en el presupuesto; se mitigan con recuperación probada.

**`X-API-Key` no es un secreto:** viaja en el bundle del navegador. Identifica al cliente, pero no protege datos.

### 2.3 Matriz de riesgo

| Hallazgos | Probabilidad | Impacto | Esfuerzo | Fase |
|---|---|---|---|---|
| H1 | Alta con Redis | Alto | S | 0 |
| H3, H4, H5, H6, H7, H9 | Media | Alto | S–M | 0 |
| H2, H8, H13 | Media | Alto | L | 1 |
| H10, H11, H15 | Media | Medio | M | 2 |
| H12 | Media | Medio | M | 3 |
| H14, H16 | Alta | Medio | L | 4 |

## 3. Arquitectura Objetivo

```mermaid
flowchart LR
  B[Navegador] -->|"/erp y /api/erp/* · cookies"| V[Vercel]
  B -->|"landing · X-API-Key"| R
  V -->|rewrite| R[NestJS en Render<br/>API + worker]
  R --> P[(Neon Postgres<br/>datos + outbox + sesiones)]
  R <--> Q[(Upstash Redis<br/>BullMQ)]
  R -->|OTLP| O[Backend OTel]
  G[GitHub Actions] -->|CI, backup, restore, reset| P
```

- **Escritura:** transacción de negocio + outbox → aviso al relay → BullMQ → handler idempotente.
- **Escalado:** la API no guarda sesiones en memoria, así que admite réplicas. Antes de pasar a dos, mover el throttler a Redis y las migraciones a un paso previo al despliegue.
- **Degradación:** sin Redis se sigue vendiendo y la auditoría espera en el outbox. Sin Postgres, `ready` devuelve 503.

### 3.1 Decisiones

| Tema | Recomendada | Coste | Alternativa económica | Coste |
|---|---|---|---|---|
| Topología | Monolito modular | Bajo | Ninguna más simple | — |
| Sesión | Access 15 min + refresh rotativo | Medio | Cookie única de 1 h, sin refresh | Bajo |
| Dominio | Rewrite de Vercel | Bajo | Dominio propio con subdominios | Bajo + dominio |
| Cola | BullMQ con sondeo reducido | Bajo | Worker que lea el outbox en Postgres | Medio |
| Circuit breaker | Timeouts + outbox | Bajo | Solo timeouts | Bajo |
| Caché/particiones | No: índices y paginación bastan a esta escala | Bajo | — | — |
| Trazas | OpenTelemetry por OTLP | Medio | Solo logs JSON con `requestId` | Bajo |
| Listados | `limit/offset`, igual que productos | Bajo | Mantener tope de 200 | Nulo |
| Flags | Variables de entorno tipadas | Bajo | — | — |

**Por qué el rewrite:** `vercel.app` y `onrender.com` son sitios distintos. Una cookie entre ambos sería de terceros y los navegadores pueden bloquearla.

### 3.2 Coste mensual

| Perfil | Composición | Total |
|---|---|---|
| Mínimo | Planes gratuitos; Render duerme tras 15 min | 0 $ |
| **Recomendado** | Render Starter; resto gratis tras F2-04 | ~7 $ |
| Holgado | Lo anterior + Upstash Fixed | ~17 $ |

No contratar Starter antes de F2-04. Neon Free ofrece 100 CU-h, unas 400 h a 0,25 CU, y el sondeo actual lo mantendría activo todo el mes. BullMQ en reposo haría unas 518.000 esperas mensuales (una cada 5 s), por encima de los 500.000 comandos gratuitos de Upstash.

### 3.3 Fuera de alcance: «Fase 2 empresarial»

| Capacidad | Disparador | Camino |
|---|---|---|
| Multi-tenant | Segundo cliente real | §5.5 |
| HA real | SLO contractual ≥ 99,9 % | 2 réplicas, Postgres HA, Redis multizona |
| Facturación fiscal, pagos, contabilidad | Uso comercial | Proyecto aparte con asesoría |
| SOC2, SSO, MFA | Requisito de cliente | Auditoría externa, IdP |
| Microservicios/Kubernetes | Varios equipos | Extraer primero el worker |

## 4. Plan por Fases

**Tamaño (trabajo humano equivalente):** S ≈ 1 h, M ≈ 2–3 h, L ≈ 4 h. No es una previsión de lo que tardará DeepSeek.

**Rutas:** `BE`=`backend/src` · `MOD`=`BE/infrastructure/modules/erp` · `PER`=`BE/infrastructure/adapters/output/persistence` · `FE`=`frontend/src` · `ERPUI`=`FE/private/application/erp`.

**Toda migración** se crea en `BE/migrations` y se registra en `MIGRATIONS` de `BE/database.config.ts`.

### Fase 0 — Red de seguridad y fallos reales

**Objetivo:** que CI detecte lo que `pg-mem` oculta. **DoD:** CI verde con Postgres y Redis reales; H1 y H3–H7 cerrados.

- [x] **F0-01 · Verificación contra infraestructura real** — M · Riesgo medio · Dep: —
  - **Descripción:** extraer de `BE/main.ts` una función `configureApp(app)` a `BE/app.setup.ts` (prefijo, helmet, pipes, filtro, CORS, body parser) y usarla también en `scripts/verify-erp.js`. Con `VERIFY_DB=postgres`, no instalar `pg-mem` y respetar `DB_*` y `REDIS_URL`. Añadir `verify:erp:pg`.
  - **Aceptación:** `verify:erp` mantiene 94 checks; `verify:erp:pg` arranca contra una BD vacía y lista los fallos reales.
  - **Prompt:** «Crea `configureApp` compartida por main.ts y verify-erp.js, y el modo VERIFY_DB=postgres sin pg-mem. No cambies comportamiento HTTP ni ocultes los checks que fallen.»
- [x] **F0-02 · Auditoría con BullMQ (H1)** — S · Riesgo bajo · Dep: F0-01
  - **Descripción:** en `adapters/output/queue/bullmq-queue.adapter.ts`, normalizar `jobId` cambiando `:` por `-`; así también salen las filas antiguas. En `MOD/erp-audit-outbox.repository.ts`, generar `eventId` con `randomUUID()`.
  - **Aceptación:** con Redis, crear un pedido deja `sent_at` no nulo y una sola fila `ORDER_CREATE` en menos de 10 s; una fila antigua con `:` también se procesa.
  - **Prompt:** «Corrige el jobId con ':' que BullMQ rechaza, en el adaptador y en newEventId. Añade a verify un check con Redis que espere ORDER_CREATE en erp_audit_log.»
- [x] **F0-03 · Esquema solo por migraciones (H4, H5)** — M · Riesgo medio · Dep: F0-01
  - **Descripción:** migración `1798761600006` con `CREATE TABLE IF NOT EXISTS` para `devices` y `saved_quotes`, copiando sus entidades y usando `gen_random_uuid()`. `synchronize` pasa a ser `DB_SYNCHRONIZE === 'true'` en todos los entornos.
  - **Aceptación:** en BD vacía con `NODE_ENV=production`, `GET /api/devices` da 200; en una BD existente no se pierden filas.
  - **Prompt:** «Añade la migración idempotente de devices y saved_quotes y haz synchronize opt-in. No toques controladores ni servicios públicos. Registra gen_random_uuid en pg-mem.»
- [x] **F0-04 · Idempotencia concurrente (H3)** — M · Riesgo alto · Dep: F0-01
  - **Descripción:** en `PER/repositories/erp-order.repository.ts`, dejar que el `23505` revierta la transacción y leer el pedido ganador **fuera** de ella. Migración `1798761600007`: `request_hash`. Misma clave con otro cuerpo → 422. En `ERPUI/orders`, crear un UUID al abrir el formulario y reutilizarlo en los reintentos.
  - **Aceptación:** 6 POST simultáneos → seis 201 con el mismo `id`, un pedido y un descuento de stock.
  - **Prompt:** «Aplica §5.3. Captura el unique violation fuera de dataSource.transaction. Añade el test de 6 peticiones concurrentes en modo Postgres y envía Idempotency-Key desde Angular.»
- [x] **F0-05 · Importación atómica y reintentable (H6)** — M · Riesgo alto · Dep: F0-01
  - **Descripción:** en `MOD/erp-products.bulk.service.ts`, `all_or_nothing` usa una sola llamada a `bulkCreate` (ya es una transacción); `valid_only` sigue por chunks. Un error técnico deja `PENDING` y relanza; `FAILED` queda para validación o último intento. En el repositorio de importación, usar `ON CONFLICT DO NOTHING RETURNING`.
  - **Aceptación:** un fallo en el segundo chunk deja 0 productos en `all_or_nothing`; el reintento termina `DONE`; un SKU concurrente cuenta como `skipped`.
  - **Prompt:** «Haz all_or_nothing realmente atómico y permite que BullMQ reintente errores técnicos. Pasa el número de intento al handler ampliando JobQueue. Sustituye el reintento fila a fila por ON CONFLICT.»
- [x] **F0-06 · Contrato de la API pública** — S · Riesgo bajo · Dep: F0-03
  - **Descripción:** crear `scripts/verify-public-api.js` para `devices`, `types`, `brands` y `saved-quotes`: estado, forma del JSON, 401 sin clave y 429. No llamar a `/devices/sync`, que usa un servicio externo.
  - **Aceptación:** pasa sin modificar los módulos `devices` ni `saved-quotes`.
  - **Prompt:** «Escribe tests de contrato de la API pública actual. Si algo parece mejorable, anótalo, pero no cambies su código.»
- [ ] **F0-07 · Retirar la clave versionada (H7)** `[REVISIÓN HUMANA]` — S · Riesgo medio · Dep: — · _código hecho (environment.ts fuera de git, set-env lo regenera); pendiente: rotar API_KEY en Render y Vercel (persona)_
  - **Descripción:** `git rm --cached` de `FE/environments/environment.ts`; `set-env.js` lo genera si falta, también en modo prod. La persona rota `API_KEY` en Render y Vercel a la vez. No reescribir el historial: basta con rotar.
  - **Aceptación:** un clon limpio compila con `API_URL` y `API_KEY`; la clave antigua da 401.
  - **Prompt:** «Deja de versionar environment.ts y haz que set-env.js lo cree si falta. No imprimas claves ni rotes nada.»
- [x] **F0-08 · CI (H9)** — M · Riesgo bajo · Dep: F0-01 a F0-07
  - **Descripción:** `.github/workflows/ci.yml` con Node 22 según §9.1; `.eslintrc.js` y script `lint:ci` sin `--fix`. El frontend instala con `--legacy-peer-deps`, igual que Vercel.
  - **Aceptación:** un PR ejecuta lint, build y verify en ambos modos; un test roto bloquea el merge.
  - **Prompt:** «Crea el workflow de §9.1 con servicios postgres:16 y redis:7. Usa permisos contents: read y claves ficticias. No reformatees el repo entero.»

### Fase 1 — Sesión segura

**Objetivo:** ningún token accesible desde JavaScript. **DoD:** login, renovación y logout funcionan en Chrome, Firefox y Safari; H2, H8 y H13 cerrados.

- [x] **F1-01 · Cookies y sesiones en backend** — L · Riesgo alto · Dep: F0-08
  - **Descripción:** migración `1798761600008` (§5.1), puerto `SessionRepository` y su adaptador. Login crea la sesión y emite las cookies de §5.2; JWT con `iss`, `aud` y `sid`. `ErpAuthGuard` acepta cookie y, si `ERP_AUTH_BEARER_ENABLED=true`, Bearer. Añadir `POST /auth/logout` y la tabla al reset.
  - **Aceptación:** cookie correcta → 200; `aud` incorrecto → 401; logout revoca la sesión; el modo Bearer sigue pasando verify.
  - **Prompt:** «Implementa §5.1 y §5.2 salvo refresh. El dominio y la aplicación no importan Nest HTTP ni TypeORM; las cookies se escriben en el controlador. Mantén Bearer tras el flag.»
- [x] **F1-02 · CSRF** — M · Riesgo alto · Dep: F1-01
  - **Descripción:** guard para `POST/PATCH/PUT/DELETE` de `/api/erp`: `Origin` exacto en `CORS_ORIGIN` (sin el comodín de Vercel) y cabecera `X-CSRF-Token` según §5.2. Login solo comprueba `Origin`. Las peticiones Bearer quedan exentas.
  - **Aceptación:** sin token, con token de otra sesión o con origen ajeno → 403; `GET` no cambia; la API pública no se ve afectada.
  - **Prompt:** «Crea ErpCsrfGuard con HMAC ligado a sid y comparación timing-safe. Cubre los 5 casos de aceptación. No lo registres para devices ni saved-quotes.»
- [ ] **F1-03 · Mismo origen** `[REVISIÓN HUMANA]` — S · Riesgo medio · Dep: F1-01 · _código hecho; URL de Render puesta en vercel.json (67b17a2); pendiente: validar que Set-Cookie llega al dominio de Vercel (persona)_
  - **Descripción:** en `frontend/vercel.json`, rewrite `/api/erp/:path*` **antes** del comodín SPA. Dev: `proxy.conf.json` hacia `localhost:3000`. Añadir `erpApiUrl: '/api'` en `set-env.js`; `apiUrl` no cambia. El backend responde `Cache-Control: no-store` en `/api/erp`. La persona aporta la URL de Render.
  - **Aceptación:** `Set-Cookie` llega al dominio de Vercel; la landing sigue llamando a `apiUrl`; una importación de 12 MB funciona a través del rewrite. Si no, dividir la subida en lotes.
  - **Prompt:** «Configura el proxy same-origin solo para /api/erp en Vercel y ng serve, y añade erpApiUrl. No cambies las llamadas de landing ni cotizador.»
- [x] **F1-04 · Frontend sin `localStorage` (H13)** — M · Riesgo alto · Dep: F1-02, F1-03
  - **Descripción:** en `FE/private/infrastructure`, los servicios usan `erpApiUrl`, sin `authHeaders()`. `ErpAuthService` guarda el usuario en un signal cargado desde `/me`. Quitar la lógica de `instanceId` y el inicializador de `app.config.ts`. Usar `withXsrfConfiguration`. Borrar una vez las claves `erp_*` antiguas. Solo un 401 cierra sesión.
  - **Aceptación:** `localStorage` no contiene token ni usuario; recargar mantiene la sesión; un 503 o corte de red no la cierra; la landing no llama a `/api/erp`.
  - **Prompt:** «Migra la sesión Angular a cookies same-origin. /me es la única fuente de identidad. Distingue 401 de error de red en guard, servicio e interceptor.»
- [x] **F1-05 · Refresh rotativo** — L · Riesgo alto · Dep: F1-04
  - **Descripción:** `POST /auth/refresh` con el algoritmo de §5.2. El interceptor hace un único refresh compartido y repite la petición una vez.
  - **Aceptación:** 5 respuestas 401 simultáneas generan 1 refresh; dos pestañas no cierran la sesión; reutilizar un token antiguo tras 10 s revoca la sesión.
  - **Prompt:** «Implementa la rotación de §5.2. La revocación por reutilización debe hacer commit antes de responder 401. En Angular usa single-flight y un máximo de un reintento.»
- [x] **F1-06 · Rate limit por cliente real (H8)** — S · Riesgo medio · Dep: F1-03
  - **Descripción:** `trust proxy` desde `TRUST_PROXY_HOPS`; medir en staging los saltos directos y vía Vercel. Añadir en login un límite de 30/min por cuenta, porque `X-Forwarded-For` puede falsificarse.
  - **Aceptación:** dos IP tienen contadores distintos; falsear la cabecera no evita el límite por cuenta.
  - **Prompt:** «Configura trust proxy por número de saltos, nunca true, y un throttle de login por cuenta normalizada además del de IP. Añade tests de ambos.»
- [x] **F1-07 · Retirar Bearer** — S · Riesgo medio · Dep: F1-05, F1-06
  - **Descripción:** `verify-erp.js` pasa a usar cookies y CSRF; login deja de devolver `accessToken`; el flag queda en `false` en producción. Actualizar `ERP.md` §6–7, `docs/API.md` y `docs/ARCHITECTURE.md`.
  - **Aceptación:** Bearer → 401 con el flag apagado; todos los checks pasan con cookies.
  - **Prompt:** «Cambia verify a un cookie jar con CSRF, elimina accessToken del cuerpo y sincroniza la documentación.»

### Fase 2 — Operabilidad

**Objetivo:** detectar un fallo y recuperarse siguiendo un procedimiento. **DoD:** una restauración probada, alertas activas y cobertura ≥ 80 % en `domain` y `application`.

- [x] **F2-01 · Tests unitarios backend** — M · Riesgo bajo · Dep: F1-07
  - **Descripción:** specs de máquina de estados, `product-bulk.validator`, casos de uso con puertos falsos, guards de auth/CSRF y rotación.
  - **Aceptación:** `npm test` pasa sin BD; umbral del 80 % solo para `domain` y `application`.
  - **Prompt:** «Escribe specs Jest de comportamiento con fakes de los puertos. No testees getters ni mocks. Configura coverageThreshold por carpeta.»
- [x] **F2-02 · Tests unitarios frontend** — M · Riesgo bajo · Dep: F1-07
  - **Descripción:** crear `tsconfig.spec.json` si falta; cubrir `ErpAuthService`, guard, interceptor, `CentsPipe` y `bulk-import.validation.ts`.
  - **Aceptación:** `ng test --watch=false --browsers=ChromeHeadless` pasa en CI.
  - **Prompt:** «Activa Karma en CI y cubre sesión, refresh único, error de red y validación de importación con HttpTestingController.»
- [x] **F2-03 · Logs estructurados** — M · Riesgo bajo · Dep: F0-08
  - **Descripción:** `nestjs-pino`; `requestId` aceptado solo si es UUID y devuelto en `X-Request-Id`; añadirlo a errores y jobs. Ocultar cookies, `authorization`, `x-api-key` y contraseñas.
  - **Aceptación:** una petición se sigue por `requestId`; un test confirma que no aparecen secretos.
  - **Prompt:** «Integra nestjs-pino con requestId y redacción. Sustituye console.log en main.ts. Nunca registres cuerpos de petición.»
- [x] **F2-04 · Colas resilientes y baratas (H10, H11, H15)** — L · Riesgo alto · Dep: F0-02, F0-05
  - **Descripción:** relay disparado tras el commit y barrido cada 10 min; `drainDelay` de 60 s y `stalledInterval` de 300 s por env; timeout de 3 s al encolar. El barrido reencola importaciones `PENDING` de más de 2 min. Añadir `enableShutdownHooks()` y `GET /health/ready` (BD obligatoria, Redis informativo).
  - **Aceptación:** con Redis parado, vender da 201 e importar da 202 en menos de 5 s; al volver Redis, ambos se completan; en reposo no hay consultas SQL durante 9 min.
  - **Prompt:** «Cambia el sondeo de 2 s por kick() tras commit más barrido lento. Añade recuperación de importaciones, timeout de encolado, readiness y cierre ordenado. Mantén handlers idempotentes.»
- [x] **F2-05 · Trazas y métricas** — M · Riesgo medio · Dep: F2-03
  - **Descripción:** `BE/telemetry.ts` cargado primero en `main.ts`; HTTP, `pg` e `ioredis` por OTLP; activo solo con `OTEL_EXPORTER_OTLP_ENDPOINT`. Métricas de §8.
  - **Aceptación:** un pedido muestra HTTP → SQL en una traza; sin endpoint no hay errores; la memoria se mantiene por debajo de 400 MB.
  - **Prompt:** «Añade OpenTelemetry opcional por env con las métricas de §8. Sin etiquetas de alta cardinalidad ni datos personales.»
- [ ] **F2-06 · Backup verificado y reset semanal** `[REVISIÓN HUMANA]` — M · Riesgo alto · Dep: F0-03, F0-08
  - **Estado:** implementado (en revisión humana). `.github/workflows/demo-maintenance.yml`, scripts, guardrails y `reset-demo.cron` corregido (`NODE_ENV=demo`, `DB_SYNCHRONIZE=false`). Los checks automáticos de `verify:erp` pasan; falta validar el workflow real en GitHub (environment `demo-maintenance` creado a mano) y confirmar la retención en el panel de Neon.
  - **Descripción:** `.github/workflows/demo-maintenance.yml`, semanal y manual: `pg_dump` por conexión directa → restaurar en un Postgres temporal → comparar conteos → subir cifrado → resetear con `NODE_ENV=demo`, `ALLOW_RESET=true` y `DB_SYNCHRONIZE=false`. Corregir también `reset-demo.cron`.
  - **Aceptación:** si la restauración o los conteos fallan, no hay reset; el artefacto no se puede leer sin la clave.
  - **Prompt:** «Crea el workflow backup→restore→compare→encrypt→reset con concurrency group y environment protegido. Nunca imprimas DATABASE_URL.»
- [ ] **F2-07 · Staging e IaC** `[REVISIÓN HUMANA]` — M · Riesgo medio · Dep: F1-03
  - **Estado:** implementado (en revisión humana). `render.yaml` declara `portfolio-api` (Starter) y `portfolio-api-staging` (free) con variables fijas y secretos `sync: false`; `frontend/vercel.json` separa los rewrites de `/api/erp` por host (producción → API de producción; cualquier otro host → staging). `npm run verify:iac` valida el blueprint (sin `render` CLI) y las contramuestras de host. Falta crear el Blueprint con el servicio de staging existente, la rama de Neon de staging y rellenar secretos/variables en el panel (CORS_ORIGIN de staging incluido).
  - **Descripción:** ampliar `render.yaml` con el servicio de staging y todas las variables (`sync: false` en secretos). Rewrite por host: producción → API de producción; cualquier otro → staging. La persona crea la rama de Neon.
  - **Aceptación:** ningún preview escribe en la BD de producción; el blueprint valida.
  - **Prompt:** «Declara staging y producción en render.yaml y separa los rewrites por host. Deja placeholders para las URL y secretos que debe completar la persona.»
- [ ] **F2-08 · Auditoría append-only** — S · Riesgo medio · Dep: F0-02 · _código hecho; `verify:erp` (pg-mem) 130 checks OK y 4 specs de migración; pendiente: ejecutar `verify:erp:pg` contra Postgres real (Docker no disponible en el entorno)_
  - **Descripción:** migración `1798761600009`: trigger que rechaza `UPDATE`/`DELETE` en `erp_audit_log` y `erp_inventory_moves`; omitir en `pg-mem`. Quitar `customerName` del payload de auditoría.
  - **Aceptación:** en Postgres, `UPDATE` y `DELETE` fallan; el reset por `TRUNCATE` funciona.
  - **Prompt:** «Añade triggers append-only, detectando pg-mem con SELECT version(). Documenta que un propietario de la BD aún puede desactivarlos.»

### Fase 3 — Paginación y rendimiento

**Objetivo:** listados y KPI correctos con más de 200 filas. **DoD:** H12 cerrado y SLO de latencia medidos.

- [x] **F3-01 · Paginación en backend** — M · Riesgo medio · Dep: F1-07
  - **Descripción:** aplicar §5.4 a `orders`, `invoices` y `audit`: DTO, puerto, caso de uso y repositorio. Migración `1798761600010`: índice `(created_at DESC, id DESC)` en pedidos y auditoría.
  - **Aceptación:** con 250 filas, `total=250`; páginas sin duplicados; `limit=201` → 400.
  - **Prompt:** «Pagina orders, invoices y audit con el contrato de §5.4 y orden estable por id. Carga las líneas solo de los pedidos de la página.»
- [ ] **F3-02 · Paginación en frontend** — M · Riesgo medio · Dep: F3-01
  - **Descripción:** componente `erp-paginator`, página en la URL y estados de carga, vacío y error. Un `normalizePage()` temporal acepta array u objeto, porque Vercel y Render no despliegan a la vez.
  - **Aceptación:** atrás/adelante conserva la página; el despliegue en cualquier orden no rompe la vista.
  - **Prompt:** «Añade paginación accesible a pedidos, facturas y auditoría, sincronizada con query params. Incluye normalizePage y anota su retirada.»
- [ ] **F3-03 · Resumen de negocio** — M · Riesgo medio · Dep: F3-01
  - **Descripción:** `GET /api/erp/reports/summary` según §5.4, calculado en SQL. Zona horaria `Europe/Madrid`; máximo 90 días.
  - **Aceptación:** los importes cuadran con un dataset fijo; `seller` no recibe campos financieros; no se carga ninguna lista completa.
  - **Prompt:** «Crea el módulo reports con puerto, caso de uso y repositorio SQL. Excluye pedidos REFUNDED de las ventas y omite importes para seller.»
- [ ] **F3-04 · Prueba de carga** — S · Riesgo bajo · Dep: F2-07, F3-03
  - **Descripción:** script `autocannon` contra staging: 50 conexiones, 80 % lecturas; subir `RATE_LIMIT_MAX` solo allí.
  - **Aceptación:** informe con p50/p95 y errores; stock final = inicial − vendido; sin 5xx.
  - **Prompt:** «Escribe la prueba de carga de 50 conexiones y la comprobación de stock. Aborta si la URL es la de producción.»

### Fase 4 — UI/UX y accesibilidad

**Objetivo:** interfaz coherente y WCAG 2.2 AA. **DoD:** axe sin violaciones graves, flujo completo con teclado y landing sin cambios visuales.

- [ ] **F4-01 · Tokens y componentes base** — L · Riesgo medio · Dep: F1-07
  - **Descripción:** tokens de §6 como variables CSS bajo `.erp-theme`; colores `erp-*` en Tailwind; componentes en `FE/private/application/erp/ui`. No editar `.card`, `.btn-primary` ni `.input-field`, que son compartidos.
  - **Aceptación:** claro y oscuro funcionan; capturas de landing y cotizador idénticas.
  - **Prompt:** «Crea los tokens y componentes de §6 aislados bajo .erp-theme. No modifiques estilos compartidos ni archivos de FE/public.»
- [ ] **F4-02 · Formularios y diálogos accesibles (H14)** — M · Riesgo medio · Dep: F4-01
  - **Descripción:** `erp-dialog` sobre `<dialog>`; `erp-field` con label y error asociados. Sustituir modales y `confirm()` en productos, pedidos y auditoría.
  - **Aceptación:** Escape cierra, el foco vuelve al disparador y los errores se anuncian.
  - **Prompt:** «Migra modales y confirm() a un dialog nativo accesible y asocia cada label con su control. No cambies la lógica de negocio.»
- [ ] **F4-03 · Español, EUR e IVA** `[REVISIÓN HUMANA]` — M · Riesgo medio · Dep: F4-01
  - **Descripción:** textos del ERP en español y `lang="es"` en su contenedor; `CentsPipe` en `es-ES`/EUR; env `ERP_CURRENCY=EUR`, `ERP_TAX_RATE=21`; actualizar seed y tests. Aprobar antes: la landing está en inglés. Resetear la demo al desplegar, porque los importes antiguos no se convierten.
  - **Aceptación:** 123456 céntimos se muestran como 1234,56 €; no quedan textos en inglés en `/erp`.
  - **Prompt:** «Localiza solo /erp a español y EUR, con IVA del 21 % por env. Actualiza las expectativas de verify. No toques la landing.»
- [ ] **F4-04 · Dashboard ejecutivo** — M · Riesgo bajo · Dep: F3-03, F4-01
  - **Descripción:** §6.3 con SVG propio, sin librería de gráficos.
  - **Aceptación:** una sola petición de datos; gráfico con tabla alternativa; vista de `seller` sin importes; correcto a 390 px.
  - **Prompt:** «Rehaz el dashboard con reports/summary y §6.3. Incluye carga, vacío y error, y una alternativa tabular al gráfico.»
- [ ] **F4-05 · Migrar vistas** — L · Riesgo medio · Dep: F3-02, F4-02, F4-03
  - **Descripción:** login, productos, importación, pedidos, facturas y auditoría pasan a componentes `erp-*`; tablas con `scope="col"` y `caption`. Un commit por vista.
  - **Aceptación:** sin `text-gray-400` en claro; sin desbordes a 390 px; la factura impresa no cambia de estructura.
  - **Prompt:** «Migra una vista por commit a los componentes erp-*. Conserva contratos y comportamiento, y revisa claro, oscuro y 390 px.»
- [ ] **F4-06 · E2E y axe en CI** — M · Riesgo medio · Dep: F4-05
  - **Descripción:** Playwright: login → producto → pedido → pagar → factura → logout; axe por vista en claro y oscuro.
  - **Aceptación:** 0 violaciones `serious` o `critical`; estable en 5 ejecuciones seguidas.
  - **Prompt:** «Añade Playwright y axe con BD efímera. Usa roles y labels como selectores, nunca esperas fijas.»
- [ ] **F4-07 · Documentación defendible** — S · Riesgo bajo · Dep: todas
  - **Descripción:** ADR breves de §3.1, runbooks de §8, evidencias en README y número real de checks. Corregir lo que `RELIABILITY.md` y `ERP.md` §15 afirman y el código no cumplía.
  - **Aceptación:** cada afirmación enlaza a código, test o medición.
  - **Prompt:** «Sincroniza ERP.md, README y docs con el código final. Elimina toda afirmación que no puedas respaldar con un archivo o test.»

  ### Fase 5 — Asistente IA

**Objetivo:** consultar y operar el ERP en lenguaje natural. **DoD:** leer, crear y pagar desde el chat, sin escrituras sin confirmar.

- [ ] **F5-01 · Asistente de solo lectura** — M · Riesgo medio · Dep: F1-07, F2-03
  - **Descripción:** puerto `LlmClient` y adaptador DeepSeek con `fetch` (modelo `deepseek-flash`, sin razonamiento). `POST /api/erp/assistant/chat` con `buscar_productos` y `listar_pedidos`, que llaman a casos de uso existentes. Máximo 4 vueltas de herramientas y 10 resultados. Env: `ASSISTANT_ENABLED`, `DEEPSEEK_API_KEY`. Límite de 10 mensajes/min por usuario y 100/día en total. No enviar nombres de clientes ni emails de la BD.
  - **Aceptación:** con un LLM falso, los tests cubren respuesta, herramienta, límite y proveedor caído (503); sin clave, el ERP arranca igual.
  - **Prompt:** «Crea el asistente de solo lectura respetando la arquitectura hexagonal, sin SDK nuevos. CI nunca llama a la API real.»
- [ ] **F5-02 · Acciones con confirmación** — M · Riesgo alto · Dep: F5-01
  - **Descripción:** `crear_producto` y `pagar_pedido` solo devuelven una propuesta firmada (HMAC: usuario, acción, argumentos, caduca en 5 min). `POST /api/erp/assistant/confirm` verifica firma y rol, valida los argumentos y ejecuta el caso de uso.
  - **Aceptación:** sin confirmar no cambia nada; `seller`, firma alterada o caducada se rechazan; confirmar dos veces no duplica producto ni factura.
  - **Prompt:** «El modelo propone y nunca ejecuta escrituras. Reutiliza validaciones y casos de uso. Sin SQL libre ni shell.»
- [ ] **F5-03 · Chat en Angular** — M · Riesgo bajo · Dep: F5-02
  - **Descripción:** vista `/erp/assistant` con mensajes, estado de carga, error y tarjeta Confirmar/Cancelar que muestre los datos exactos. Historial solo en memoria, últimos 10 mensajes. Respuestas como texto, sin `innerHTML`.
  - **Aceptación:** los cuatro ejemplos funcionan; cancelar no llama a `confirm`.
  - **Prompt:** «Crea un chat mínimo con los estilos actuales del ERP. Sin streaming ni librerías.»
  - Adaptador `LlmClient` compatible con la API de OpenAI, con `fetch`.
  Env: `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` (sustituyen a `DEEPSEEK_API_KEY`).
  Por defecto: `https://api.z.ai/api/paas/v4` y `glm-4.7-flash`.
- Aceptación extra: prueba manual con 20 frases en español; al menos 18 eligen
  la herramienta y los argumentos correctos. Un 429 muestra un aviso claro.

## 5. Contratos Técnicos Clave

### 5.1 DDL

```sql
CREATE TABLE erp_sessions (
  id uuid PRIMARY KEY,                 -- generado en la aplicación
  user_id integer NOT NULL REFERENCES erp_users(id) ON DELETE CASCADE,
  refresh_hash char(64) NOT NULL,      -- SHA-256; nunca el token
  previous_hash char(64),
  rotated_at timestamptz,
  expires_at timestamptz NOT NULL,     -- 7 días, no se prolonga
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON erp_sessions (user_id);
ALTER TABLE erp_idempotency_keys ADD COLUMN request_hash char(64); -- NULL = fila antigua
```

### 5.2 Sesión

| Cookie en producción | HttpOnly | Path | Vida |
|---|---|---|---|
| `__Host-erp_access` | Sí | `/` | 15 min |
| `__Secure-erp_refresh` | Sí | `/api/erp/auth` | 7 días |
| `__Host-erp_csrf` | No | `/` | 7 días |

Todas con `Secure`, `SameSite=Lax` y sin `Domain`. En desarrollo HTTP, los mismos nombres sin prefijo ni `Secure`; Angular recibe el nombre por `environment`.

- **CSRF** = `HMAC-SHA256(ERP_CSRF_SECRET, sid)`. En `/refresh`, `sid` sale del refresh token.
- **Refresh token** = `<sid>.<32 bytes aleatorios en base64url>`.

```text
refresh(token):
  tx: fila = SELECT ... WHERE id = sid FOR UPDATE
    no existe | revocada | caducada     -> INVALID
    hash == refresh_hash                -> rotar; previous_hash = anterior -> OK
    hash == previous_hash y < 10 s      -> RACE
    otro caso                           -> revoked_at = now() -> INVALID
  commit
  OK -> 200 + cookies | RACE -> 409, el cliente repite la petición | INVALID -> 401
```

El logout corta el refresh al instante; un access ya emitido puede valer hasta 15 min.

### 5.3 Reintentos e idempotencia

| Operación | Clave | Política |
|---|---|---|
| `POST /orders` | `Idempotency-Key` + usuario | Mismo hash → mismo pedido; distinto → 422 |
| Auditoría | `event_id` único | 3 intentos, backoff exponencial; el outbox conserva el original |
| Importación | `import-<id>` | 3 intentos; SKU existente = `skipped` |
| Refresh | Hash rotativo | 1 reintento de la petición original |
| `GET` en UI | — | Reintento manual; automático solo en `wake` |

Evento: `{ eventId, userId, action, entity, entityId, payload, requestId }`.

### 5.4 API

```yaml
POST /api/erp/auth/login:   200 { user: { id, email, role }, demoMode } + cookies
POST /api/erp/auth/refresh: 200 | 401 | 409
POST /api/erp/auth/logout:  204
GET  /api/erp/health/ready: 200 | 503 { db, queue }
GET  /api/erp/{orders|invoices|audit}?limit=50&offset=0:
  200 { items: [], total: 250 }     # limit 1..200; admin en invoices y audit
GET  /api/erp/reports/summary?from=2026-12-01&to=2026-12-30:
  200:
    orders: { total: 42, byStatus: { PENDING: 5 } }
    lowStockCount: 3
    sales: { netCents: 1250000, averageCents: 29762 }   # solo admin
    daily: [{ date: "2026-12-01", netCents: 40000 }]    # solo admin
    topProducts: [{ productId: 1, name: "…", qty: 9 }]
```

Ventas = `subtotal_cents` de facturas emitidas en el periodo, excluidos los pedidos `REFUNDED`. Los errores mantienen `{ statusCode, error, message, details }` y añaden `requestId`.

### 5.5 Multi-tenant futuro (solo diseño)

No añadir `tenant_id` ahora: una columna que nadie filtra aparenta un aislamiento que no existe. Camino: crear `erp_tenants` → columna nullable → backfill → `NOT NULL` → unicidad `(tenant_id, sku)` y `(tenant_id, number)` → `TenantContext` obligatorio en repositorios → RLS como segunda barrera.

## 6. Sistema de Diseño Visual

**Dirección:** herramienta de trabajo densa y sobria. El color indica acción o estado, nunca decora. Las cifras mandan.

### 6.1 Tokens

| Token | Claro | Oscuro | Contraste calculado |
|---|---|---|---|
| `bg` / `surface` | `#F9FAFB` / `#FFFFFF` | `#0B1120` / `#111827` | — |
| `text` | `#111827` | `#F9FAFB` | — |
| `text-muted` | `#6B7280` | `#9CA3AF` | 4,63 / 6,99 |
| `action` + texto | `#2563EB` + blanco | `#06B6D4` + `#111827` | 5,17 / 7,31 |
| `control-border` | `#6B7280` | 4,83 / 3,67 |
| `success` | `#047857` | `#34D399` | 5,48 / 9,23 |
| `warning` | `#B45309` | `#FBBF24` | 5,02 / 10,63 |
| `danger` | `#B91C1C` | `#F87171` | 6,47 / 6,41 |

`text-muted` se midió sobre `bg` en claro y `surface` en oscuro; los demás, sobre `surface`, y `action` con su texto.

- **Tipografía:** Inter 12/14/16/20/28; texto base 14/20; importes con `tabular-nums`, alineados a la derecha.
- **Espaciado:** 4, 8, 12, 16, 24, 32. **Radio:** 6 en controles, 10 en superficies. **Sombra:** solo en diálogos.
- **Movimiento:** 150 ms; desactivado con `prefers-reduced-motion`.

### 6.2 Componentes

`erp-button`, `erp-field`, `erp-dialog`, `erp-table`, `erp-paginator`, `erp-status`, `erp-kpi`, `erp-empty`, `erp-alert`. Cada uno cubre los estados que le correspondan: normal, hover, foco, deshabilitado, cargando y error.

### 6.3 Dashboard

1. Selector de periodo: 7, 30 o 90 días.
2. Ventas netas como cifra principal; al lado, ticket medio, pedidos y stock bajo.
3. Ventas diarias a dos tercios del ancho; pedidos pendientes al lado.
4. Productos más vendidos y stock bajo, con enlace a la acción.

`seller` ve pedidos, pendientes y stock. A 390 px, una columna en ese mismo orden.

### 6.4 Checklist WCAG 2.2 AA

- [ ] Texto ≥ 4,5:1; controles y foco ≥ 3:1
- [ ] Todo operable con teclado, foco visible y no tapado por la cabecera
- [ ] Objetivos táctiles ≥ 24×24 px
- [ ] Labels y errores asociados; el estado no depende solo del color
- [ ] Cambios asíncronos anunciados con `aria-live`
- [ ] Sin pérdida de contenido a 320 px ni con zoom del 200 %
- [ ] Título de página e idioma correctos

## 7. Seguridad y Cumplimiento

GDPR y SOC2 son **referencia**, no certificación.

| Control | Implementación | Evidencia | Referencia |
|---|---|---|---|
| Acceso | Cookies, CSRF, RBAC en servidor | F1-01 a F1-07 | SOC2 CC6 |
| Secretos | Paneles de proveedor; rotación semestral o tras fuga | F0-07 | SOC2 CC6 |
| Cifrado en tránsito | TLS y verificación de certificado en BD | `database.config.ts` | GDPR art. 32 |
| Cifrado en reposo | Proveedor; backups cifrados aparte | F2-06, confirmar en panel | GDPR art. 32 |
| Auditoría | Outbox + append-only | F0-02, F2-08 | SOC2 CC7 |
| Minimización | Sin PII en logs ni auditoría; datos ficticios | F2-03, F2-08 | GDPR art. 5 |
| Retención | Reset semanal; backups 30 días | F2-06 | GDPR art. 5 |
| Cambios | PR, CI y revisión | F0-08 | SOC2 CC8 |

| Recurso | admin | seller |
|---|---|---|
| Productos y movimientos | Leer y escribir | Leer |
| Pedidos | Todo | Leer y crear |
| Facturas, auditoría, reset | Todo | — |
| Importaciones | Todas | Solo las propias (ABAC por `created_by`) |
| Ventas en informes | Sí | — |

No introducir un motor de políticas: dos roles y una regla de propiedad no lo justifican.

**Límite de la auditoría:** el reset la vacía y el propietario de la BD puede desactivar el trigger. Es append-only para la aplicación, no inmutable ante un administrador.

## 8. Observabilidad y SRE

| SLI | SLO a 30 días | Alerta |
|---|---|---|
| Disponibilidad de `live` | 99 % con Starter; sin SLO en plan gratuito | 3 fallos seguidos |
| Respuestas 5xx | < 1 % | > 5 % en 5 min |
| p95 de lectura / pedido | < 400 / < 800 ms, sin cold start | Doble del SLO en 10 min |
| Antigüedad del outbox | p95 < 60 s | > 15 min |
| Importaciones fallidas | < 2 % por causa técnica | 2 seguidas |
| Restauración | 1 correcta por semana | Workflow fallido |

Son objetivos iniciales: ajustarlos con los datos de F3-04. **RPO:** hasta 7 días con el dump semanal; Neon Free permite volver hasta 6 h atrás. **RTO objetivo:** 2 h, por confirmar en un simulacro.

El monitor externo llama a `live`, nunca a `ready`, para no despertar Neon.

**Runbooks mínimos:**

1. **API caída:** `live` → logs de Render → último despliegue → rollback.
2. **BD caída o cuota agotada:** `ready` → panel de Neon → ampliar plan o restaurar.
3. **Outbox atascado:** estado de Redis → log del relay → reiniciar; no borrar filas.
4. **Datos corruptos:** detener escrituras → restaurar en una rama → comparar conteos → cambiar `DATABASE_URL`.
5. **Secreto filtrado:** rotar → revocar todas las sesiones → revisar auditoría.

## 9. CI/CD e IaC

### 9.1 Pipeline

```text
PR   -> backend:  npm ci -> lint:ci -> test -> build -> verify:erp -> verify:erp:pg -> API pública
     -> frontend: npm ci --legacy-peer-deps -> set-env -> test -> build
     -> e2e + axe (desde F4-06)
main -> CI verde -> despliegue Render y Vercel -> smoke: live, login, /me, logout
```

Los pasos de test se incorporan cuando exista su tarea (F2-01, F2-02).

| Entorno | Frontend | API | BD |
|---|---|---|---|
| dev | `ng serve` + proxy | Local | Docker |
| staging | Preview de Vercel | Render gratuito | Rama de Neon |
| prod (demo) | Vercel | Render Starter | Neon |

**IaC:** `render.yaml`, `vercel.json` y workflows. Terraform no compensa con cuatro proveedores y una persona.

**Migraciones:** solo aditivas; retirar columnas en un despliegue posterior. No ejecutar `down` en producción.

**Rollback:** volver al despliegue anterior en ambos proveedores. Durante la Fase 1, `ERP_AUTH_BEARER_ENABLED=true` mantiene compatible el frontend anterior; no retirarlo hasta que F1-05 esté estable.

## 10. Presupuesto de Tokens y Ejecución

| Fase | Tareas | S/M/L | Horas humanas | Tokens (hipótesis) |
|---|---|---|---|---|
| 0 | 8 | 3/5/0 | 13–18 | 0,6–1,0 M |
| 1 | 7 | 3/2/2 | 15–17 | 0,7–1,1 M |
| 2 | 8 | 1/6/1 | 17–23 | 0,8–1,3 M |
| 3 | 4 | 1/3/0 | 7–10 | 0,4–0,6 M |
| 4 | 7 | 1/4/2 | 17–21 | 0,8–1,3 M |
| **Total** | **34** | **9/20/5** | **69–89** | **3,3–5,3 M** |

En 6 semanas son 12–15 h semanales; en 4, 17–22 h. Los tokens incluyen lectura e iteraciones, pero **no están medidos**: recalibrar tras las tres primeras tareas.

**MoSCoW**

- **Must:** F0 completa, F1 completa, F2-01, F2-03, F2-04, F2-06.
- **Should:** F2-02, F2-07, F2-08, F3-01, F3-02, F3-03, F4-01, F4-02, F4-07.
- **Could:** F2-05, F3-04, F4-03, F4-04, F4-05, F4-06.
- **Won't:** todo §3.3.

Si falta tiempo, recortar los Could. F4-07 cierra lo que se haya completado.

| Quién | Qué |
|---|---|
| DeepSeek | Implementar todas las tareas, de una en una |
| Opus | Revisar los diffs de F0-04, F0-05, F1-01, F1-02, F1-05, F2-04 y F2-06; desbloquear tras 2 intentos fallidos |
| Persona | Secretos, paneles, costes, tareas `[REVISIÓN HUMANA]` y merge |

## 11. Riesgos y Mitigaciones

| # | Riesgo | Mitigación |
|---|---|---|
| 1 | El cambio de sesión deja a todos fuera | Modo dual con flag; probar en staging |
| 2 | El rewrite rechaza importaciones grandes | Probar 12 MB en F1-03; dividir en lotes |
| 3 | `verify:erp:pg` revela más fallos | Registrarlos y corregirlos antes de Fase 1 |
| 4 | El reset apunta a una BD equivocada | Environment protegido y comprobación del host |
| 5 | Cuotas gratuitas agotadas | F2-04 antes de Starter; alertas de consumo |
| 6 | El ejecutor debilita tests para pasar | Prohibido en el prompt; revisar diffs de tests |
| 7 | Cambios visuales en la landing | Estilos aislados y comparación de capturas |
| 8 | Frontend y API se despliegan desfasados | Contratos tolerantes, cambios aditivos |
| 9 | OpenTelemetry agota 512 MB | Opcional por env; medir antes de activar |
| 10 | Angular 19/NestJS 10 envejecen; NgRx 21 no corresponde a Angular 19 | Comprobar soporte; actualización en proyecto aparte |

## 12. Anexos

**Glosario.** *Outbox:* evento guardado en la misma transacción que el negocio. *Relay:* proceso que lo lleva a la cola. *Idempotencia:* repetir sin duplicar efectos. *CSRF:* petición forzada desde otro sitio. *SLI/SLO:* medida y objetivo. *RPO/RTO:* datos y tiempo máximos de pérdida. *RLS:* filtrado por fila en Postgres.

**Fuera del plan, pero conviene saberlo**

- La secuencia de facturas puede dejar huecos si una transacción se revierte. No es numeración fiscal.
- `PAID → REFUNDED` no repone stock ni emite rectificativa.
- Con la clave pública, cualquiera puede listar `saved-quotes` y lanzar `devices/sync` (10/min). Se deja así por la restricción de no tocar esa API.

**Referencias internas:** [`ERP.md`](./ERP.md) · [`ARCHITECTURE.md`](./docs/ARCHITECTURE.md) · [`API.md`](./docs/API.md) · [`RELIABILITY.md`](./docs/RELIABILITY.md) · [`REVIEW.md`](./docs/REVIEW.md)

**Referencias externas** (consultadas el 2026-12-30; revisar precios antes de contratar)

- [Rewrites](https://vercel.com/docs/routing/rewrites) y [límites](https://vercel.com/docs/limits) de Vercel: 120 s de espera al origen
- [Render Free](https://render.com/docs/free): suspensión a los 15 min
- [Planes de Neon](https://neon.com/docs/introduction/plans): 100 CU-h, 0,5 GB, restauración de 6 h
- [Precios de Upstash](https://upstash.com/pricing/redis) y [BullMQ en Upstash](https://upstash.com/docs/redis/integrations/bullmq)

## PROMPT PARA DEEPSEEK V4.1 FLASH

```text
Eres el desarrollador que ejecuta PLAN_REFORMA_ERP.md en este monorepo (NestJS 10 + Angular 19).

TAREA: <ID>          FASE: <N>

ANTES DE EDITAR
1. Lee AGENTS.md, la ficha de la tarea, las secciones que cita y los archivos que nombra.
2. Comprueba que sus dependencias están marcadas [x]. Si no, detente e indícalo.
3. Si lleva [REVISIÓN HUMANA], presenta el cambio propuesto y espera aprobación.

REGLAS
- Una tarea = una rama `reforma/<ID>` = un PR. No adelantes otras tareas.
- domain/ no importa NestJS ni TypeORM; application/ depende solo de domain y puertos.
- No cambies la landing, el cotizador ni los módulos devices y saved-quotes.
- No edites migraciones existentes: crea una nueva y regístrala.
- No borres, saltes ni relajes tests para que pasen.
- No imprimas ni guardes secretos. No ejecutes nada contra producción.
- Dependencias nuevas: solo las que nombra la ficha.
- Si el código contradice el plan, detente y explica la diferencia.

VERIFICACIÓN
- npm run build:all y npm run verify:erp
- npm run verify:erp:pg con Postgres y Redis (desde F0-01)
- Tests nuevos de cada criterio de aceptación
- Tras 2 intentos fallidos con el mismo error, detente y entrega el diagnóstico.

ENTREGA
1. Archivos cambiados y motivo.
2. Cada criterio de aceptación con su evidencia (comando y resultado).
3. Qué no pudiste verificar.
4. Marca [x] en el plan solo si se cumplen todos los criterios.
5. Actualiza ERP.md si tomaste una decisión de diseño.

ORDEN Y PUERTA DE SALIDA
Fase 0: F0-01, 02, 03, 04, 05, 06, 07, 08 -> CI verde con infraestructura real
Fase 1: F1-01, 02, 03, 04, 05, 06, 07     -> sin tokens en localStorage
Fase 2: F2-01, 02, 03, 04, 06, 07, 08, 05 -> restauración probada
Fase 3: F3-01, 02, 03, 04                 -> KPI correctos con más de 200 filas
Fase 4: F4-01, 02, 03, 04, 05, 06, 07     -> axe limpio y documentación veraz
No empieces una fase hasta que una persona apruebe la puerta de la anterior.
```
