# RELIABILITY.md — Colas, redundancia y fallos

> Reporte de cuánta redundancia tiene el ERP hoy y qué ocurre ante caídas.
> Reporte en vivo: `GET /api/erp/health/redundancy` (admin) y liveness
> público `GET /api/erp/health/live`.

## 1. Cola de trabajos (BullMQ)

- Módulo: `ErpQueueModule` provee el puerto `JOB_QUEUE`.
- Con `REDIS_URL` definido → `BullMqQueueAdapter` (cola `erp-jobs`).
- Sin `REDIS_URL` (dev/tests) → `InMemoryQueueAdapter` (no duradera).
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
  después. Un relay (cada 2 s, `ERP_OUTBOX_INTERVAL_MS`) lo empuja a BullMQ y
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

## 5. Costo mensual orientativo (USD)

| Pieza | Opción free | Opción paga |
|---|---|---|
| Redis (cola) | Upstash/Redis Cloud ~0-10 $ | 15-30 $ |
| Réplicas backend | Render Starter 7 $ c/u | 2 réplicas ~14-60 $ |
| Postgres HA/replica | Neon/Supabase free (no HA) | 19-100+ $ |
| Pooler (PgBouncer) | incluido en Neon/Supabase | 0-10 $ |

Configuración "demo presentable": 1 instancia + Redis free (10/90 checks
menos) + backup → **~7-15 $/mes**. "Resilient" real (2 réplicas + Redis + BD
con HA) → **~40-90 $/mes**.
