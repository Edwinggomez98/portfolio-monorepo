# RELIABILITY.md — Colas, redundancia y fallos

> Reporte de cuánta redundancia tiene el ERP hoy y qué ocurre ante caídas.
> Reporte en vivo: `GET /api/erp/health/redundancy` (admin) y liveness
> público `GET /api/erp/health/live`.

## 1. Cola de trabajos (BullMQ)

- Módulo: `ErpQueueModule` provee el puerto `JOB_QUEUE`.
- Con `REDIS_URL` definido → `BullMqQueueAdapter` (cola `erp-jobs`).
- Sin `REDIS_URL` (dev/tests) → `InMemoryQueueAdapter` (no duradera).
- **Relay de auditoría (F2-04):** tras el commit de la operación se llama a
  `kick()`, que vuelca el outbox en el siguiente tick sin que la petición espere;
  un barrido lento (`ERP_OUTBOX_SWEEP_MS`, 10 min) retoma lo pendiente. Ya no hay
  sondeo cada 2 s. Si Redis está caído, el encolado tiene timeout de 3 s
  (`ERP_QUEUE_ENQUEUE_TIMEOUT_MS`) y la fila queda en el outbox hasta que
  `onOnline` o el barrido la reenvían.
- Primer uso: **auditoría** (`erp.audit.record`). Los controladores de
  productos y pedidos encolan la auditoría en lugar de bloquear la petición
  con un `INSERT` extra. Si la cola falla, `ErpAuditQueueService` degrada a
  escritura directa: la auditoría nunca tumba la operación.
- Idempotencia: cada evento lleva `eventId` (jobId en BullMQ + columna
  `erp_audit_log.event_id` única). Reentregas no duplican filas.
- Reintentos: `attempts=3` con backoff exponencial. Si un worker muere a
  mitad del job, `lockDuration`/`stalledInterval` vencen el lock y BullMQ
  re-encola el job como *stalled* para otro worker.
- Concurrencia y límites configurables por env (`ERP_QUEUE_*`, ver
  `backend/.env.example`).

## 2. Reporte de redundancia

`GET /api/erp/health/redundancy` devuelve un `score` 0-100 y `level`
(`none` / `partial` / `resilient`) calculado con los checks de la
configuración **en ejecución**:

| Check | Peso | Qué aporta | Cómo activarlo |
|---|---|---|---|
| Cola distribuida (Redis/BullMQ) | 25 | Los jobs sobreviven a la caída del API | `REDIS_URL=redis://…` |
| Timeouts de BD | 15 | Una consulta colgada no tumba la instancia | `DB_STATEMENT_TIMEOUT_MS` |
| Pool acotado | 10 | No agota conexiones con concurrencia | `DB_POOL_MAX` |
| BD alcanzable | 10 | `SELECT 1` | — |
| Backup lógico | 15 | Restauración tras corrupción | `ERP_BACKUP_ENABLED=true` |
| Rate limit | 10 | Protección de saturación | `RATE_LIMIT_MAX` |
| Migraciones automáticas | 5 | Réplica nueva arranca sola | `migrationsRun` |

Sin Redis ni backup el score ronda **40-55 (`none`/`partial`)**; con Redis y
backup sube a **85+ (`resilient`)**.

### Lo que este reporte NO mide (está fuera del proceso)

El código no puede saber cuántas réplicas del backend corren, si el Postgres
tiene HA o réplica de lectura, ni si hay multi-región. Eso se configura en la
plataforma:

- **Réplicas del backend**: `numInstances >= 2` en Render/Railway/Fly. El
  backend es stateless (estado en Postgres), así que escala horizontalmente;
  las migraciones concurrentes las protege `migrationsRun` + locks.
- **Postgres HA**: Neon/Supabase/Railway con failover o réplica de lectura.
- **Pooler (PgBouncer)**: delante de Postgres, sobre todo con 50 tenants.
- **Healthcheck**: `healthCheckPath: /api/erp/health/live` en `render.yaml`.
- **Throttler**: el contador es por proceso; con N réplicas el límite real
  es N × `RATE_LIMIT_MAX` (aceptable; para límites exactos hace falta Redis
  storage en el throttler).

## 3. ¿Qué pasa si el servicio se cae a media subida?

"Subida" puede referirse a dos cosas distintas:

### 3.1 Subida/procesamiento de un job en segundo plano

- **Con Redis (BullMQ)**: el job ya está persistido en Redis antes de que la
  petición responda. Si el API/worker muere mientras procesa, el lock vence
  y el job se re-encola (*stalled*). Al reiniciar, otro worker lo procesa.
  Como el handler es idempotente (`event_id` único), no hay duplicados.
  Resultado: **at-least-once, sin pérdida**.
- **Sin Redis (memoria)**: el job pendiente se pierde al morir el proceso.
  Aceptable en dev; por eso el reporte lo marca como "no duradero".

### 3.2 Creación de un producto / pedido / ajuste (transacción de BD)

- Toda operación que toca stock corre dentro de `dataSource.transaction`
  (`createAtomically`, `adjustStock`, `updateStatus`). Si el proceso muere a
  mitad, Postgres hace **ROLLBACK**: no queda stock descontado sin pedido ni
  pedido sin líneas. Es atómico por ACID, no por código.
- **Auditoría = cero pérdida (patrón transactional outbox).** Los eventos de
  pedido (`ORDER_CREATE`, `ORDER_STATUS`, `INVOICE_ISSUE`) se insertan en
  `erp_audit_outbox` **dentro de la misma transacción** que el pedido. Si la
  operación hace commit, el evento existe aunque el proceso muera justo
  después. Un relay (`kick()` tras el commit + barrido cada
  `ERP_OUTBOX_SWEEP_MS`) lo empuja a BullMQ y
  marca `sent_at`; al reiniciar retoma los pendientes. El worker es
  idempotente (`erp_audit_log.event_id` único).
- **Respuesta HTTP perdida = reintento seguro (`Idempotency-Key`).**
  `POST /api/erp/orders` acepta la cabecera `Idempotency-Key`. La clave
  `(scope, key)` se guarda en `erp_idempotency_keys` dentro de la misma
  transacción que el pedido; un reintento con la misma clave devuelve el
  pedido ya creado sin volver a descontar stock. Dos reintentos concurrentes:
  el segundo choca con la PK y hace rollback de su propio trabajo.

## 4. Qué falla y cómo se degrada

| Fallo | Efecto | Mitigación actual |
|---|---|---|
| Redis caído | Auditoría pasa a escritura directa; la petición sigue | `ErpAuditQueueService` fallback |
| Postgres caído | 500; health `db_reachable=false` | Liveness separado de readiness |
| Consulta lenta | `statement_timeout` la corta | Pool + timeouts |
| Pico de tráfico | 429 tras `RATE_LIMIT_MAX` | Throttler configurable |
| Instancia muerta | Otra réplica atiende (si hay >1) | Backend stateless |
| Worker muerto a mitad de job | Job re-encolado como stalled | BullMQ locks + idempotencia |

## 5. Trazas y métricas (F2-05)

OpenTelemetry es **opt-in por env**: solo con `OTEL_EXPORTER_OTLP_ENDPOINT`
(`src/telemetry.ts`, cargado primero en `main.ts`). Sin ese valor no se crean
exporters, ni providers, ni instrumentaciones, y los helpers de negocio son
no-op: la API arranca y sirve igual (lo comprueba `verify:erp`).

| Pieza | Qué se exporta | Notas |
|---|---|---|
| Trazas | HTTP, Express, `pg`, `ioredis` por OTLP/HTTP (`/v1/traces`) | `ignoreIncomingRequestHook` excluye `health/live`; `pg` sin parámetros |
| Métricas | `erp.http.server.requests`, `erp.orders.paid`, `erp.orders.paid.duration_ms`, `erp.audit.outbox.age_seconds`, `erp.import.failures`, `erp.process.memory.rss_bytes` | Temporality `DELTA` para no acumular series |
| Recurso | `service.name=erp-api`, `service.version` | Viaja en el `Resource`, no como etiqueta |
| Sin PII | `http.route` (plantilla), nunca la URL cruda ni ids | `reason` de importación acotada a 6 códigos |
| Memoria | `ERP_OTEL_MAX_SPANS` (2048) acota la cola de spans | Riesgo 9 del plan: medir antes de activar en 512 MB |

Al cerrar el proceso (SIGTERM/SIGINT, junto a `enableShutdownHooks()`) se
desactivan las instrumentaciones y se hace flush de los providers OTel.

## 6. Backup verificado y reset semanal (F2-06)

El mantenimiento semanal corre en `.github/workflows/demo-maintenance.yml`
(domingo 03:00 UTC y manual). Orden estricto; si un paso falla, los siguientes
no se ejecutan y **no hay reset**:

1. **Backup** (`backend/scripts/demo-backup.js`): `pg_dump --format=plain` por
   **conexión directa**. Si `DATABASE_URL` pasa por un pooler (Neon `-pooler`
   o PgBouncer `:6432`) se usa `DATABASE_URL_DIRECT` o `DB_DIRECT_HOST`.
2. **Restore** (`backend/scripts/demo-restore.js`): restaura el dump en un
   Postgres 16 temporal (contenedor del runner) y **compara conteos** por tabla
   con el origen. Si la restauración falla o los conteos no coinciden, aborta.
3. **Cifrado**: el dump comprimido se cifra con `openssl enc -aes-256-cbc
   -pbkdf2` usando `BACKUP_ENCRYPTION_KEY` (secreto del environment) y se
   comprueba que se descifra con la misma clave.
4. **Artefacto**: se sube `erp-demo.sql.gz.enc` + `restore-report.json`
   (retención 30 días). Sin la clave no se puede leer.
5. **Reset** (`backend/scripts/demo-maintenance.js` + `reset-demo.job.js`):
   solo tras el environment protegido `demo-maintenance` y con
   `NODE_ENV=demo`, `ALLOW_RESET=true`, `DB_SYNCHRONIZE=false` y
   `DEMO_RESET_CONFIRM=confirm`.

**Guardrails comunes** (`backend/src/jobs/backup-helpers.ts`):

- `NODE_ENV=production` bloquea siempre el reset; `ALLOW_RESET!=true` también.
- **Destino autorizado:** si se definen `ERP_RESET_DB_HOST`, `ERP_RESET_DB_PORT`
  y `ERP_RESET_DB_NAME`, la BD real debe coincidir en host, puerto y base; si
  no, el reset se aborta (riesgo 4 del plan).
- **Sin secretos en argv ni logs:** la contraseña de la URL se quita de argv
  para `pg_dump`/`psql` y se pasa por `PGPASSWORD`; todos los errores pasan por
  `sanitizeErrorMessage` antes de escribirse.
- `DB_SYNCHRONIZE=true` se rechaza en el mantenimiento: la demo no debe alterar
  el esquema.

**Cron del sistema** (`backend/scripts/reset-demo.cron`): usa `NODE_ENV=demo` y
`DB_SYNCHRONIZE=false` (antes usaba `development`, que con el `synchronize`
antiguo podía tocar el esquema, H5) y `ERP_BACKUP_ENABLED=true` con conexión
directa. La retención de backups (30 días) se apoya en la expiración de la rama
despreciable de Neon; confirmar en el panel.

Para probarlo en local: `npm run erp:backup` (necesita `pg_dump` en el PATH y
`DATABASE_URL`) y `npm run erp:demo-maintenance` (exige los mismos flags que el
workflow).

## 7. Staging y separación de hosts (F2-07)

- **Render (`render.yaml`):** `portfolio-api` (plan Starter, producción) y
  `portfolio-api-staging` (plan free, se suspende a los 15 min de inactividad).
  Cada servicio tiene su propia `DATABASE_URL`: la de staging debe apuntar a la
  rama de Neon de staging, nunca a la de producción. Los secretos y las URLs
  (`DATABASE_URL`, `DATABASE_URL_DIRECT`, `API_KEY`, `ERP_JWT_SECRET`,
  `ERP_CSRF_SECRET`, `DEMO_PASSWORD`, `REDIS_URL`, `CORS_ORIGIN`) van con
  `sync: false` y se rellenan en el panel.
- **Vercel (`frontend/vercel.json`):** el rewrite de `/api/erp/:path*` se
  decide por host: el host de producción
  (`portfolio-monorepo-two.vercel.app`) va a la API de producción; cualquier otro
  host (preview `*-git-*.vercel.app` o dominio custom de staging) va a la API de
  staging. Como el host manda, un preview nunca escribe en la BD de producción.
- **Validación:** `npm run verify:iac` comprueba el blueprint (YAML, variables,
  `sync: false` en secretos por servicio) y contramuestras de host. Requisito
  de la persona: `render blueprints validate render.yaml` y rellenar los
  secretos/variables en ambos paneles.

## 8. Costo mensual orientativo (USD)

| Pieza | Opción free | Opción paga |
|---|---|---|
| Redis (cola) | Upstash/Redis Cloud ~0-10 $ | 15-30 $ |
| Réplicas backend | Render Starter 7 $ c/u | 2 réplicas ~14-60 $ |
| Postgres HA/replica | Neon/Supabase free (no HA) | 19-100+ $ |
| Pooler (PgBouncer) | incluido en Neon/Supabase | 0-10 $ |

Configuración "demo presentable": 1 instancia + Redis free (10/90 checks
menos) + backup → **~7-15 $/mes**. "Resilient" real (2 réplicas + Redis + BD
con HA) → **~40-90 $/mes**.
