# ERP.md — Documento de Diseño del Proyecto

> ERP de demostración para portafolio.
> Documento vivo. Actualiza este archivo cada vez que tomes una decisión de diseño.

---

## 1. Objetivo del proyecto

Construir un ERP funcional de demostración que sirva como pieza central del portafolio. No compite con Odoo ni SAP: su propósito es demostrar criterio técnico y de negocio, no volumen de features.

Qué debe demostrar al reclutador:

- Entiendes lógica de negocio real (inventario, ventas, facturación), no solo CRUDs.
- Tomas decisiones de arquitectura defendibles (transacciones, roles, auditoría).
- Piensas en seguridad y en el ciclo de vida de los datos (reset, backups, secretos).
- Sabes documentar y explicar lo que construiste.

**Regla de oro:** si no puedes explicar en una entrevista por qué tomaste una decisión, no la incluyas.

---

## 2. Alcance del MVP (y lo que queda fuera)

### ✅ Dentro del MVP

| Módulo | Qué incluye |
|---|---|
| Autenticación | Login con email/usuario y contraseña. Sesión con JWT o cookie httpOnly. |
| Roles (RBAC) | Al menos dos roles: `admin` y `vendedor`. El vendedor no ve finanzas ni auditoría. |
| Productos / Inventario | CRUD con SKU, nombre, precio, stock actual. Registro de movimientos IN/OUT. Ajustes manuales IN/OUT auditados (solo admin). Importación masiva XLSX/CSV (plantilla, validación local, job en cola). Ver §15. |
| Ventas | Crear pedido → descuenta stock atómicamente → estados (Pendiente → Pagado → Enviado). |
| Facturación | Factura imprimible con numeración consecutiva y cálculo de impuestos (HTML print + PDF con `jsPDF`). |
| Cronjob semanal | Reset de datos de demo a un estado semilla. |
| Modo demo | Credenciales visibles en el login, solo si `DEMO_MODE=true`. |

### ❌ Fuera del MVP (roadmap futuro)

- Multi-tenant real.
- Integración con pasarelas de pago.
- Reportes avanzados / BI.
- App móvil.
- Notificaciones por email.

**Consejo:** cada feature fuera del MVP anótala aquí como "roadmap". Un reclutador valora más un MVP sólido y bien documentado que un proyecto a medio terminar con 20 módulos.

---

## 3. Stack recomendado

Elige uno y justifícalo en el README. Sugerencia (adaptada al stack actual del monorepo: NestJS + TypeORM + PostgreSQL + Angular):

- **Backend:** Node.js + TypeScript (NestJS o Express) o Python + FastAPI/Django.
- **Base de datos:** PostgreSQL (transacciones ACID reales, `SELECT ... FOR UPDATE`).
- **ORM:** Prisma (Node) o SQLAlchemy/Alembic (Python). Migraciones versionadas obligatorias.
- **Frontend:** React + Vite (o Next.js) + Tailwind.
- **Autenticación:** JWT corto + refresh token, o sesión con cookie httpOnly + SameSite.
- **Cronjob:** cron del sistema, o scheduler de la plataforma (Vercel Cron, Railway Cron, GitHub Actions scheduled, systemd timer).
- **Despliegue:** Railway / Fly.io / Render / Vercel + Supabase/Neon. Elige uno gratuito o de bajo costo.

> ⚠️ **Cuidado con:** usar SQLite en producción para una demo que simula concurrencia. Para portafolio, PostgreSQL comunica "sé lo que es una transacción".

---

## 4. Modelo de datos (borrador inicial)

```text
users            (id, email, password_hash, role, created_at)
products         (id, sku UNIQUE, name, price_cents, stock, created_at, updated_at)
import_jobs      (id, status, mode, file_name, total_rows, processed_rows, inserted_rows, skipped_rows, invalid_rows, errors_json, created_by, error, started_at, finished_at)
import_job_rows  (id, job_id, idx, sku, name, description, price_cents, stock, min_stock, link)
inventory_moves  (id, product_id, type IN|OUT, qty, reason, ref_order_id, created_at)
orders           (id, customer_name, status, total_cents, created_at)
order_items      (id, order_id, product_id, qty, unit_price_cents, line_total_cents)
invoices         (id, order_id UNIQUE, number SERIAL, issued_at, tax_cents, total_cents)
audit_log        (id, user_id, action, entity, entity_id, payload_json, created_at)
```

### Decisiones de diseño clave

- `price_cents` como entero. Nunca `float` para dinero. Se evitan errores de redondeo.
- `order_items.unit_price_cents` se copia del producto al crear el ítem. Si mañana cambias el precio del producto, la factura histórica no debe cambiar.
- `invoices.number` con secuencia (`SERIAL`). Numeración consecutiva es un requisito legal en muchos países; demuéstralo.
- `inventory_moves` es un libro mayor inmutable. Nunca hagas `UPDATE` sobre movimientos; solo `INSERT`. El stock actual se puede derivar o mantener en `products.stock` con reconciliación.
- `audit_log` registra quién hizo qué. Barato de implementar, muy visible en entrevistas.
- Doble autenticación: `ApiKeyGuard` global para la API pública del portfolio; `/api/erp/*` está exento de `X-API-Key` y usa `ErpAuthGuard` con JWT propio firmado con `ERP_JWT_SECRET` + `@Roles('admin')`. El token del ERP no abre rutas de la API pública ni viceversa.
- La creación de producto y los ajustes manuales de stock registran movimientos con `created_by` igual al usuario autenticado (nunca 0), y el stock inicial se crea en la misma transacción que el producto. La importación masiva aplica la misma regla por producto (ver §15).
- La emisión de factura al pasar `PENDING → PAID` ocurre en la misma transacción y con la fila del pedido bloqueada (`FOR UPDATE`): nunca queda un pedido `PAID` sin factura ni una factura sin transición.
- La anulación `PENDING → CANCELLED` repone el stock y deja movimientos `IN` trazables en la misma transacción.

---

## 5. Lógica de negocio que NO debes descuidar

Estos son los puntos donde la mayoría de los portafolios fallan y donde tú puedes destacar.

### 5.1 Venta y descuento de stock (transacción atómica)

Al crear un pedido:

1. Abrir transacción.
2. Para cada ítem: `SELECT stock FROM products WHERE id = ? FOR UPDATE`.
3. Verificar `stock >= qty`. Si no, rollback y responder error `409 Conflict`.
4. `UPDATE products SET stock = stock - ? WHERE id = ?`.
5. `INSERT INTO inventory_moves (type='OUT', ...)`.
6. `INSERT INTO orders, order_items`.
7. Commit.

**Por qué importa:** sin `FOR UPDATE`, dos ventas simultáneas pueden vender el mismo stock. Un reclutador senior preguntará esto.

### 5.2 Estados del pedido

Define una máquina de estados explícita y rechaza transiciones inválidas:

```text
PENDING → PAID → SHIPPED
PENDING → CANCELLED
PAID    → REFUNDED
```

Si llega una transición no permitida, responde `422` con detalle. No dejes que el frontend controle el estado.

### 5.3 Facturación

- Se emite solo cuando el pedido pasa a `PAID`.
- `invoices.order_id` es `UNIQUE` (una factura por pedido).
- El número de factura es consecutivo y no reutilizable.
- El total se congela al emitir: si mañana cambias el precio del producto, la factura no se altera.
- El frontend expone la factura imprimible en `/erp/invoices/:id/print` (vista print-friendly + descarga PDF con `jsPDF`). La autorización de la factura la valida siempre el backend (`@Roles('admin')`).

### 5.4 Eliminación de productos

Nunca hagas `DELETE` físico de un producto con ventas asociadas. Usa soft delete (`deleted_at`) o marca `archived`. Si el reclutador ve que borras productos referenciados por facturas, pierdes puntos.

---

## 6. Seguridad — dónde tener cuidado

| Riesgo | Cómo evitarlo |
|---|---|
| Credenciales hardcodeadas | Usa `.env` + `DEMO_MODE`. Ver §7. |
| Contraseñas en texto plano | bcrypt/argon2 siempre, incluso para la demo. |
| SQL injection | Usa el ORM o consultas parametrizadas. Cero concatenación. |
| JWT sin expiración | Implementado: access token de 15 min en cookie httpOnly (`__Host-erp_access`) + refresh rotativo de 7 días (`__Secure-erp_refresh`, hash SHA-256 en `erp_sessions`). |
| Tokens accesibles desde JavaScript | Implementado: ningún token se guarda en `localStorage`; el frontend obtiene la identidad de `/api/erp/auth/me`. Las respuestas de `login`/`refresh` no devuelven `sid` ni `accessToken`: los tokens viajan solo en cookies httpOnly. Al arrancar borra una vez las claves `erp_*` antiguas. |
| CSRF | Implementado (`ErpCsrfGuard`): `Origin` exacto en `CORS_ORIGIN` y `X-CSRF-Token` = HMAC-SHA256(`ERP_CSRF_SECRET`, `sid`) en toda mutación de `/api/erp/*`. |
| Sesión no revocable | Implementado: `POST /api/erp/auth/logout` revoca la sesión; reutilizar un refresh token antiguo revoca la sesión y la rotación es atómica (`SELECT ... FOR UPDATE`). `ErpAuthGuard` consulta `erp_sessions` en cada petición: un access token de una sesión revocada o caducada da `401` al instante. |
| IP real tras proxy | `trust proxy` por número de saltos (`TRUST_PROXY_HOPS`), nunca `true`, más límite de login por cuenta. |
| CORS abierto | Lista blanca explícita del dominio del frontend. |
| Endpoints sin autorización | Middleware de auth y middleware de rol por ruta. Verifica en el servidor, no en el cliente. |
| Datos de otros usuarios | Aunque sea demo, filtra por `user_id`/`tenant` si aplica. |
| DROP DATABASE accidental | El cronjob nunca hace `DROP`. Ver §8. |
| Secretos en el repo | `.gitignore` para `.env`. Revisa antes de cada push. |
| Rotación de secretos | `ERP_JWT_SECRET_PREVIOUS` y `ERP_CSRF_SECRET_PREVIOUS` (lista separada por comas): la clave activa firma, las previas solo verifican, así los tokens/CSRF de antes de rotar siguen valiendo hasta caducar. Sin `_PREVIOUS` la rotación cierra todas las sesiones (esperado ante fuga). Sin clave activa se falla cerrado (`401`/`403`), nunca hay valor por defecto. |
| Verificación JWT | `JwtAccessTokenService` fija `algorithms: ['HS256']` y exige `iss` y `exp`; `ErpAuthGuard` exige `aud` (un token sin `aud` es `401`). |
| CORS con credenciales | `CORS_ALLOW_VERCEL=true` solo acepta `portfolio-monorepo-two.vercel.app` y sus previews `portfolio-monorepo-two-*` (`CORS_VERCEL_PROJECT`), no cualquier `*.vercel.app`: con `credentials: true` un tercero podría lanzar peticiones autenticadas. |
| Logs con datos sensibles | Implementado (F2-03): pino con `requestId` (`X-Request-Id`, solo UUID) y allowlist de cabeceras; nunca se registran cookies, `authorization`, `x-api-key` ni cuerpos de petición; redacción de contraseñas y tokens. |
| Auditoría manipulable | Implementado (F2-08): triggers `BEFORE UPDATE OR DELETE` en `erp_audit_log` y `erp_inventory_moves` (migración `1798761600009`) que rechazan cambios; el `TRUNCATE` del reset sigue funcionando. El payload de auditoría de pedidos ya no incluye `customerName`. Límite: es append-only para la aplicación; el propietario de la BD puede desactivar los triggers (`ALTER TABLE ... DISABLE TRIGGER`). En `pg-mem` los triggers se omiten. |

### Middleware mínimo obligatorio

- `requireAuth` — valida sesión/JWT (`ErpAuthGuard`: cookie httpOnly, `iss`/`aud` verificados y revocación en `erp_sessions`).
- `requireRole('admin')` — protege rutas de finanzas, auditoría y configuración.
- `validate(schema)` — valida body/query con DTOs + `class-validator`.
- `rateLimit` — al menos en `/login` (10 req/min por IP + 30 req/min por cuenta).
- `csrf` — `Origin` exacto + `X-CSRF-Token` en mutaciones del ERP.

---

## 7. Credenciales de demo — estrategia correcta

**Regla:** las credenciales de demo no se hardcodean. Se leen de variables de entorno.

### Variables de entorno

```env
DEMO_MODE=true
DEMO_USER=admin
DEMO_PASSWORD=j3kl12j53425o
# Sesión (Fase 1): cookies httpOnly + CSRF. En producción: Bearer deshabilitado.
ERP_AUTH_ISSUER=erp-portfolio
ERP_AUTH_AUDIENCE=erp-frontend
ERP_AUTH_BEARER_ENABLED=false
ERP_CSRF_SECRET=<valor aleatorio largo>
```

### Comportamiento esperado

- Si `DEMO_MODE=true`, el login muestra en texto pequeño: `Demo: admin / j3kl12j53425o`.
- Si `DEMO_MODE=false`, el bloque de credenciales no se renderiza y el backend no acepta esas credenciales como atajo.
- En **development** (`environment.production === false`) y con `DEMO_MODE=true`, los campos email/password se **autocompletan** con el admin de demo al cargar el login. En **producción** no se autocompletan: solo se muestra el bloque con las credenciales y un botón **Set** por rol que las rellena en los campos.
- El usuario admin de demo se siembra en el script de seed con contraseña hasheada.
- **Rendimiento y concurrencia (carga multi-host):** `GET /api/erp/products` está paginado (`limit` 1-200, default 50, `offset`, `search` por SKU/nombre con ILIKE) y devuelve `{ items, total }`; el dashboard usa una única petición a `GET /api/erp/reports/summary` (periodo de 7, 30 o 90 días; KPIs y series calculados en SQL) en lugar de traer el catálogo entero. El gráfico de ventas diarias es SVG propio con tabla alternativa y `seller` ve pedidos, pendientes y stock sin importes (F4-04). El pool de `pg` es configurable (`DB_POOL_MAX` default 20, `DB_IDLE_TIMEOUT_MS`, `DB_CONNECTION_TIMEOUT_MS`, `DB_STATEMENT_TIMEOUT_MS`, `DB_QUERY_TIMEOUT_MS` default 15 s) y el rate limit global es configurable (`RATE_LIMIT_MAX`, default 60/min). Las transacciones de pedido (`createAtomically`) y cancelación bloquean todos los productos en un único `SELECT ... FOR UPDATE` ordenado por id, sin N+1, e insertan movimientos e ítems en batch.
- **Resumen de negocio (`GET /api/erp/reports/summary`, F3-03):** agregados en SQL (nunca listas completas). Rango `from`/`to` inclusivo en `Europe/Madrid` (por defecto 30 días; máximo 90; `from > to` o fecha inválida → `400`). Los pedidos se filtran por `created_at` convertido a límites UTC de medianoche Madrid; las ventas son `subtotal_cents` de facturas con `issued_at` en el rango excluyendo pedidos `REFUNDED`; `daily` agrupa por `issued_at`; `topProducts` devuelve 5 productos por unidades vendidas (sin importes). `seller` recibe `orders`, `lowStockCount` y `topProducts`, pero el repositorio ni siquiera calcula `sales`/`daily` para ese rol.
- **Asistente IA (`POST /api/erp/assistant/chat` y `/confirm`, F5-01/F5-02):** puerto `LlmClient` con adaptador compatible OpenAI (`OpenAiCompatibleLlmClient`, `fetch`, sin SDK). Env `LLM_BASE_URL` (default `https://api.z.ai/api/paas/v4`), `LLM_MODEL` (default `glm-4.7-flash`), `LLM_API_KEY` y `ASSISTANT_ENABLED`. Sin clave o con el proveedor caído el ERP arranca igual y `/chat` responde `503`; ante `429`/`5xx` del proveedor el adaptador reintenta hasta 3 veces con backoff exponencial y respeta `Retry-After` (si el `429` persiste, `/chat` responde `503` indicando la cuota). Tiempos: `LLM_TIMEOUT_MS` (timeout por llamada, default 25 s), `LLM_MAX_TOKENS` (tope de salida, default 600) y `ASSISTANT_TOTAL_TIMEOUT_MS` (presupuesto total del chat, default 90 s) para no superar el corte de ~120 s de los proxies (Vercel) con modelos con thinking como Gemini 3.x. Proveedores compatibles con OpenAI: el modelo debe existir en su catálogo y soportar tools. Opciones gratuitas verificadas (2027-01): Google AI Studio (`https://generativelanguage.googleapis.com/v1beta/openai/`, modelo `gemini-3.8-flash` o `gemini-3.1-flash-lite`, sin tarjeta; el adaptador elimina `additionalProperties` del schema de tools porque Gemini lo rechaza con `400` y preserva/reenvía el `extra_content.google.thought_signature` de cada `tool_call` — Gemini 3 rechaza con `400` el segundo turno si falta), Groq (`https://api.groq.com/openai/v1`, p. ej. `openai/gpt-oss-20b`), OpenRouter (`https://openrouter.ai/api/v1`, modelos `:free`). Evitar OpenCode Zen para el asistente: sus `-free` agotan cuota pronto (`429 FreeUsageLimitError`) y `glm-4.7-flash` no existe en su catálogo. Herramientas de lectura `buscar_productos` y `listar_pedidos` (llaman a `ProductsUseCase.listPage` / `OrdersUseCase.list`; máximo 4 vueltas y 10 resultados; nunca envían `customerName` ni emails de la BD al modelo). Límite en memoria de 10 mensajes/min por usuario y 100/día global (ventana móvil de 24 h) → `429` con `retryAfterSeconds`. Las herramientas de escritura `crear_producto` y `pagar_pedido` **no ejecutan nada**: solo devuelven en `proposals` un token firmado con HMAC-SHA256 (`ASSISTANT_CONFIRM_SECRET`, fallback `ERP_CSRF_SECRET`/`ERP_JWT_SECRET`) que liga usuario, acción, argumentos normalizados, nonce y caducidad de 5 min. `POST /api/erp/assistant/confirm` (solo admin, CSRF) verifica firma/caducidad/usuario/rol, revalida argumentos y ejecuta `ProductsUseCase.create` o `OrdersUseCase.transition(PAID)`; el nonce se consume una vez (idempotente ante doble confirmación concurrente o repetida) y si falla se libera. Firma alterada/caducada/argumentos inválidos → `400`; seller u otro usuario → `403`. La auditoría `PRODUCT_CREATE` incluye `source: 'assistant'`. En el frontend (`/erp/assistant`, `ErpAssistantComponent`, F5-03) hay un chat mínimo con cuatro ejemplos (stock bajo, últimos pedidos, crear producto, pagar pedido), estado de carga y error, historial solo en memoria del que se envían los últimos 10 mensajes y respuestas renderizadas como texto (sin `innerHTML`); las propuestas se muestran con sus datos exactos y solo se ejecutan al pulsar Confirmar (deshabilitado para `seller`), mientras que Cancelar no llama a `/confirm`.
- **Cold start (Render gratuito):** al abrir `/erp/login`, el frontend consulta `GET /api/erp/auth/wake` (público, sin tocar DB) con timeout de 4 s y reintentos cada 4 s. Mientras el backend no responda, el login muestra un loader con 9 mensajes graciosos rotativos (uno cada 7 s). Si en ~90 s no despierta, oculta el loader y muestra el formulario igualmente. Al despertar, carga las credenciales de demo. En el resto de vistas del ERP (dashboard, productos, pedidos, facturas, auditoría y factura imprimible) se muestran skeletons mientras el backend no responde, y un aviso con botón de reintento si la petición falla.
- **Health check, auth check y reinicio del backend:** `GET /api/erp/health/live` (público, sin DB; `healthCheckPath` en `render.yaml`) es el liveness y `GET /api/erp/auth/wake` devuelve `{ ok, instanceId, startedAt }`. El frontend guarda el `instanceId` al hacer login: en el arranque de la app y en el guard de cada ruta protegida llama a `GET /api/erp/auth/me` (auth check). Si responde `401` (sesión caducada o revocada), el frontend limpia el usuario en memoria, redirige a `/erp/login?reason=session_expired` con aviso y el interceptor `erpUnauthorizedInterceptor` intenta un único `POST /api/erp/auth/refresh` (single-flight) antes de cerrar la sesión. Un error de red o `503` **no** cierra la sesión. El `instanceId` es informativo: la identidad sale siempre de `/me` (cookies httpOnly, sin tokens en `localStorage`). |

### Lo que NO debes hacer

- ❌ `const DEMO_PASS = "j3kl12j53425o"` en el código.
- ❌ Mostrar credenciales en un endpoint público tipo `/api/demo-creds`.
- ❌ Dejar `DEMO_MODE=true` en un despliegue que pretendas presentar como "producción".

**Nota para tu caso:** `j3kl12j53425o` está bien porque no es una contraseña real, pero documéntalo en el README como credencial de demo, no como secreto.

---

## 8. Cronjob de limpieza semanal

**Estrategia recomendada:** reset a estado semilla, no `DROP`.

```text
Domingo 03:00 → ejecutar script reset-demo
  1. (Opcional) Backup lógico: pg_dump a almacenamiento temporal.
  2. TRUNCATE de tablas transaccionales: orders, order_items, invoices, inventory_moves, audit_log.
  3. Re-ejecutar seed: productos, clientes, usuario admin, algunas ventas de ejemplo.
  4. Registrar la ejecución en una tabla job_runs (id, job_name, started_at, finished_at, status, error).
```

### Por qué no `DROP DATABASE`

- Rompe migraciones y secuencias si no se recrean con cuidado.
- Si el reclutador está probando la app en ese momento, la experiencia se rompe.
- `TRUNCATE` + seed es idempotente, reversible y más fácil de explicar en entrevista.

### Implementación

- **Cron del sistema:** `0 3 * * 0 /usr/bin/node dist/jobs/reset-demo.job.js >> /var/log/erp-reset.log 2>&1` (archivo listo en `backend/scripts/reset-demo.cron`; compilar con `npm run build:backend` antes).
- **GitHub Actions scheduled:** `.github/workflows/demo-maintenance.yml` (`cron: '0 3 * * 0'` y `workflow_dispatch`) ejecuta backup → restore → compare → cifrado → artefacto → reset contra la DB de demo (ver «Mantenimiento semanal (F2-06)» más abajo).
- **Scheduler de la plataforma:** Railway Cron / Vercel Cron / Fly Machines.
- **Implementación actual:** `ErpResetService` ejecuta `TRUNCATE` tabla por tabla con `RESTART IDENTITY CASCADE` (reutilizable en PostgreSQL y pg-mem), reinicia `erp_invoice_number_seq`, toma `pg_try_advisory_xact_lock` (conflicto → `409`) y registra cada ejecución en `erp_job_runs`. El entrypoint `src/jobs/reset-demo.job.ts` y `scripts/reset-demo.ts` reutilizan el mismo servicio y aplican los guardrails antes de inicializar Nest/DB. El seed genera 600 productos repartidos en 20 familias (30 variantes por familia), con precios, niveles de stock y mínimos variados, más 180 pedidos con varias líneas, 48 clientes demo, pedidos creados por admin y vendedor, estados mixtos, facturas consecutivas y fechas distribuidas en los últimos 90 días para que el dashboard y los reportes no nazcan vacíos. Los movimientos `IN`/`OUT` y reposiciones por cancelación mantienen el ledger conciliado con el stock actual. La UI de auditoría (admin) muestra `erp_job_runs` y permite lanzar el reset manual.
- **Backup lógico:** `src/jobs/backup-demo.ts` ejecuta `pg_dump --format=custom` antes del reset cuando `ERP_BACKUP_ENABLED=true` (directorio `ERP_BACKUP_DIR`, por defecto `backend/backups/`). Si el backup falla, el reset se aborta. El cron de `backend/scripts/reset-demo.cron` ya lo activa y apunta a `/var/backups/erp`. Desde F2-06 el dump usa conexión directa (`DATABASE_URL_DIRECT`/`DB_DIRECT_HOST` si `DATABASE_URL` pasa por pooler) y la contraseña va por `PGPASSWORD`, no en argv. Restauración: `pg_restore --clean --if-exists --dbname <url> <archivo>.dump` (dumps custom) o `psql --set ON_ERROR_STOP=1 --file <archivo>.sql` (dumps planos del workflow).
- **CSV demo descargable:** `frontend/public/assets/data/erp-products-demo-7000.csv` tiene 7.000 productos ficticios válidos para el importador (§15), con el formato de columnas compatible y SKU `DEMO-*` para poder cargarlo también sobre la base con los 600 SKU del seed. Se regenera con `node scripts/generate-erp-demo-csv.js`.
- **Verificación:** `npm run verify:erp` ejecuta el conjunto de checks contra pg-mem, incluidos idempotencia del reset, cantidad y consistencia de catálogo/pedidos/facturas/movimientos de seed, reportes, idempotencia HTTP (`Idempotency-Key`), guardrails del servicio y del job compilado, importación masiva y auth check (`auth/me` con y sin token, `auth/wake` con `instanceId`).
- **Mantenimiento semanal (F2-06):** `.github/workflows/demo-maintenance.yml` (domingo 03:00 UTC y manual, `concurrency: demo-maintenance`, environment protegido `demo-maintenance`). Orden: `backend/scripts/demo-backup.js` (`pg_dump --format=plain` por conexión directa: `DATABASE_URL_DIRECT`/`DB_DIRECT_HOST` si la URL pasa por pooler) → `backend/scripts/demo-restore.js` (restaura en un Postgres 16 temporal y compara conteos por tabla; si falla, no hay reset) → cifrado `openssl enc -aes-256-cbc -pbkdf2` con `BACKUP_ENCRYPTION_KEY` + comprobación de descifrado → artefacto `erp-demo.sql.gz.enc` + `restore-report.json` (30 días) → `backend/scripts/demo-maintenance.js` (exige `NODE_ENV=demo`, `ALLOW_RESET=true`, `DB_SYNCHRONIZE=false`, `DEMO_RESET_CONFIRM=confirm` y destino autorizado `ERP_RESET_DB_HOST/PORT/NAME`). `reset-demo.cron` usa ya `NODE_ENV=demo` y `DB_SYNCHRONIZE=false`. Helpers y guardrails en `src/jobs/backup-helpers.ts`; la contraseña de la URL sale de argv para `pg_dump`/`psql` (`PGPASSWORD`) y todos los errores se sanean. `verify:erp` cubre los guardrails, la conexión directa, la comparación de conteos y el saneado.

### Guardrails obligatorios

- El script debe negarse a ejecutarse si `NODE_ENV=production` o si `ALLOW_RESET!=true`. Así evitas desastres.
- Debe ser idempotente: ejecutarlo dos veces seguidas deja el mismo estado.
- Debe loguear inicio, fin y errores en `job_runs`.
- Debe tener un timeout y un lock (ej. `pg_advisory_lock`) para evitar ejecuciones solapadas.

---

## 9. Estructura de carpetas sugerida

```text
erp-demo/
├─ backend/
│  ├─ src/
│  │  ├─ modules/
│  │  │  ├─ auth/
│  │  │  ├─ products/
│  │  │  ├─ inventory/
│  │  │  ├─ orders/
│  │  │  ├─ invoices/
│  │  │  └─ audit/
│  │  ├─ middlewares/
│  │  ├─ db/            (migrations, seed)
│  │  └─ jobs/          (reset-demo.ts)
│  ├─ scripts/
│  └─ .env.example
├─ frontend/
│  ├─ src/
│  │  ├─ pages/
│  │  ├─ components/
│  │  └─ lib/api.ts
│  └─ .env.example
├─ docs/
│  ├─ ERP.md            ← este archivo
│  ├─ ARCHITECTURE.md
│  └─ API.md
├─ README.md
└─ docker-compose.yml   (opcional, para levantar Postgres local)
```

---

## 10. README del repo — qué debe incluir

Un README de portafolio bien hecho vale más que 500 líneas de código extra.

1. Una frase de qué es y para quién.
2. Link a la demo en vivo y a las credenciales de demo (visibles en el login).
3. Screenshot o GIF de 15 segundos mostrando el flujo: login → crear producto → vender → factura.
4. Stack y por qué lo elegiste (una línea por decisión).
5. Arquitectura en un diagrama ASCII o Mermaid.
6. Cómo correrlo localmente (paso a paso, con `docker compose up` idealmente).
7. Decisiones de diseño clave (enlaza a `docs/ARCHITECTURE.md`): transacciones, RBAC, reset semanal, credenciales de demo.
8. Roadmap (lo que quedó fuera del MVP).
9. Limitaciones conocidas — ser honesto suma puntos.

---

## 11. Checklist antes de publicar el portafolio

### Funcionalidad

- [x] Login funciona con `admin`/email y con el rol `vendedor` (`seller`).
- [x] Crear producto, editarlo, archivarlo (no borrarlo físicamente).
- [x] Ajustes manuales de stock `IN`/`OUT` auditados y movimientos de inventario consultables.
- [x] Crear venta descuenta stock y registra movimiento OUT.
- [x] Venta con stock insuficiente devuelve error claro (`409` con detalle).
- [x] Factura se emite solo al pasar a `PAID`, con número consecutivo.
- [x] Factura imprimible + descarga PDF (`/erp/invoices/:id/print`).
- [x] `vendedor` no puede acceder a rutas de finanzas/auditoría (probar con curl).

### Seguridad

- [x] Contraseñas hasheadas en DB.
- [x] `.env` fuera del repo, `.env.example` dentro.
- [x] `DEMO_MODE=false` oculta las credenciales del login.
- [x] Rate limit en `/login`.
- [x] CORS restringido al dominio del frontend.

### Operación

- [x] Cronjob configurado (`backend/scripts/reset-demo.cron`) y ejecutado manualmente vía servicio/verify.
- [x] `job_runs` registra la ejecución.
- [x] El script de reset se niega a correr en producción (servicio y job compilado verificados).
- [x] Backup lógico configurado (`pg_dump --format=custom` antes del reset con `ERP_BACKUP_ENABLED=true` en el cron; si falla, el reset se aborta).

### Colas, outbox y readiness (F2-04)

- **Outbox sin sondeo agresivo:** el relay de auditoría ya no consulta cada 2 s. El
  camino normal es `kick()` tras el commit (productos, pedidos vía outbox en
  transacción, login, refresh, importación) y un barrido lento cada
  `ERP_OUTBOX_SWEEP_MS` (default 10 min). `flush()` sigue disponible para verify.
- **BullMQ barato en reposo:** `drainDelay` 60 s y `stalledInterval` 300 s
  (`ERP_QUEUE_DRAIN_DELAY_MS`, `ERP_QUEUE_STALLED_INTERVAL_MS`). `kick()` escribe
  el marker oficial del worker para despertarlo tras un commit sin esperar a la
  ventana larga; sin tráfico no hay kicks.
- **Fallos de Redis:** `queue.add` tiene timeout de 3 s (`ERP_QUEUE_ENQUEUE_TIMEOUT_MS`).
  Si Redis está caído, `POST /orders` responde 201 y `POST /products/bulk` 202 con
  el job en `PENDING`; una fila pudo quedar sin `sent_at` en el outbox. Al volver
  Redis, `onOnline` re-enchufa el `flush()` y el barrido de importaciones;
  además el barrido re-encola `PENDING` de más de `ERP_IMPORT_STALE_PENDING_MS`
  (2 min) con `started_at IS NULL` (idempotente por `jobId = import-<id>`).
- **Readiness:** `GET /api/erp/health/ready` (público) devuelve
  `{ ok, db, queue }`; **BD obligatoria**: si falla la BD → `503`. Redis es
  informativo (`queue.connected: false` no tumba el 200). El monitor externo
  sigue llamando a `live`, nunca a `ready`, para no despertar Neon.
- **Cierre ordenado (H15):** `app.enableShutdownHooks()` en `main.ts`; un SIGTERM
  ejecuta `onModuleDestroy` (cierre de worker y cola con timeout de 5 s) sin
  dejar sockets colgados si Redis está caído.
- **En reposo no hay consultas SQL:** los timers de barrido llama solo cada 10
  min y una sola query; `verify` tiene un check opt-in
  (`VERIFY_IDLE_MS=540000`) que instrumenta `DataSource.query` y exige 0
  consultas durante la ventana.
- **Reset y cola (coherencia ids):** el `TRUNCATE` del reset reinicia los ids de
  `erp_import_jobs`. Como el `jobId` es `import-<id>`, si Redis conserva jobs
  completados con el mismo id, BullMQ devuelve el job existente y no ejecuta el
  nuevo. El reset llama a `queue.clear()` (`obliterate` en BullMQ, reseteo en
  memoria) tras el commit; si Redis está caído, el fallo se registra y el
  barrido recoge la importación pendiente.

### Mantenimiento semanal (F2-06)
- **Workflow:** `.github/workflows/demo-maintenance.yml`, domingo 03:00 UTC o manual
  (`workflow_dispatch` con `skip_reset`). `concurrency: demo-maintenance`
  (`cancel-in-progress: false`) y environment protegido `demo-maintenance`.
- **Cadena:** `demo-backup.js` (`pg_dump --format=plain` por conexión directa)
  → `demo-restore.js` (Postgres 16 temporal + comparación de conteos por tabla)
  → gzip → `openssl enc -aes-256-cbc -pbkdf2` (con comprobación de descifrado)
  → artefacto de 30 días (`erp-demo.sql.gz.enc` + `restore-report.json`)
  → `demo-maintenance.js` (reset con `NODE_ENV=demo`, `ALLOW_RESET=true`,
  `DB_SYNCHRONIZE=false`, `DEMO_RESET_CONFIRM=confirm`). Si el dump, la
  restauración o los conteos fallan, **no hay reset**.
- **Guardrails:** destino autorizado `ERP_RESET_DB_HOST/PORT/NAME` (si difiere,
  aborta), `NODE_ENV=production` y `ALLOW_RESET!=true` bloquean, el
  mantenimiento rechaza `DB_SYNCHRONIZE=true`. La contraseña sale de argv
  (`PGPASSWORD`) y los errores se sanean (`sanitizeErrorMessage`): nunca se
  imprime `DATABASE_URL`. Helpers en `src/jobs/backup-helpers.ts`.
- **Cron del sistema:** `backend/scripts/reset-demo.cron` usa `NODE_ENV=demo` y
  `DB_SYNCHRONIZE=false` (antes `development`, H5) y backup con conexión directa.
- **Retención:** artefactos 30 días; la rama despreciable de Neon expira en 30
  días (confirmar en el panel). `verify:erp` cubre los guardrails, la conexión
  directa, la comparación de conteos y el saneado.

### Staging e IaC (F2-07)
- **Dos servicios en `render.yaml`:** `portfolio-api` (plan `starter`, producción y
  siempre despierto) y `portfolio-api-staging` (plan `free`, se suspende a los
  15 min de inactividad). Ambos: `runtime: node`, `rootDir: backend`,
  `buildCommand: npm ci && npm run build`, `startCommand: npm run start:prod`,
  `healthCheckPath: /api/erp/health/live`, `NODE_ENV=production`, `DB_SSL=true`,
  `CORS_ALLOW_VERCEL=true`, `ERP_AUTH_BEARER_ENABLED=false`, `ALLOW_RESET=false`,
  `DB_SYNCHRONIZE=false`.
- **Secretos en el panel, nunca en el repo:** `DATABASE_URL`, `DATABASE_URL_DIRECT`,
  `API_KEY`, `ERP_JWT_SECRET`, `ERP_CSRF_SECRET`, `DEMO_PASSWORD`, `REDIS_URL` y
  `CORS_ORIGIN` se declaran con `sync: false`. Cada servicio rellena los suyos:
  staging usa su propia rama de Neon (`DATABASE_URL` distinta) y su `CORS_ORIGIN`.
- **Rewrites por host (`frontend/vercel.json`):** `/api/erp/:path*` con
  `has: [{ type: host, value: portfolio-monorepo-two.vercel.app }]` →
  `https://portfolio-api-dzjw.onrender.com/api/erp/:path*`; el siguiente rewrite
  con host `suf: ".vercel.app"` y `neq: portfolio-monorepo-two.vercel.app` (cualquier
  preview `*-git-*.vercel.app`) →
  `https://portfolio-api-staging.onrender.com/api/erp/:path*`. El rewrite de
  producción va **antes** del de staging y el fallback SPA a `/index.html` va
  después de ambos. Un preview/staging nunca alcanza la API de producción.
  Se añade `Cache-Control: no-store` a `/api/erp/:path*` en Vercel (cinturón y
  tirantes sobre las cookies de sesión; la API ya lo emite).
- **Límite de Vercel:** una condición `host` escrita como regex/string no coincide
  con el host (Vercel compara literal), por eso el rewrite de staging usa el
  objeto `{ suf, neq }` documentado. Un dominio custom de staging necesitaría
  una tercera regla con su host exacto antes de la de `suf`.
- **No se puede usar `vercel.ts` a la vez que `vercel.json`:** Vercel solo permite
  uno de los dos. Si un host custom o el dominio de producción cambia, se edita
  el rewrite de producción en `frontend/vercel.json` (y la constante `PROD_HOST`
  de `scripts/verify-iac.js`).
- **Verificación:** `npm run verify:iac` valida el YAML, las variables y los
  secretos por servicio, y las contramuestras de host (producción → solo prod;
  preview/staging → solo staging). No sustituye a `render blueprints validate`,
  que valida contra el esquema de Render (requiere el Render CLI).
- **Pendiente para la persona:** crear en Render el Blueprint con el servicio de
  staging (o sincronizar el blueprint), crear la rama de Neon de staging, rellenar
  los `sync: false` de ambos servicios y el `CORS_ORIGIN` de staging.

### Trazas y métricas (F2-05)
- **Opt-in por env:** OpenTelemetry se activa solo con `OTEL_EXPORTER_OTLP_ENDPOINT`.
  Sin ese valor, `src/telemetry.ts` no crea exporters, ni providers, ni
  instrumentaciones; los helpers de negocio (`recordHttpRequest`,
  `recordOrderPaid`, `recordImportFailure`, `runInSpan`) son no-op y el coste
  es un `if`. `verify:erp` exige que la API arranca y sirve igual sin endpoint.
- **Instrumentación automática:** `http`, `express`, `pg` e `ioredis`, cargada
  primero en `main.ts` (antes de Nest/TypeORM/BullMQ) para que los parches
  apliquen a los módulos ya importados. Un pedido se ve como HTTP → negocio →
  SQL en una misma traza.
- **Sin datos personales ni alta cardinalidad:** HTTP usa `http.route` (plantilla,
  p. ej. `/api/erp/orders/:id`), nunca la URL cruda; `pg` va con
  `enhancedDatabaseReporting: false` (sin parámetros SQL); las importaciones se
  etiquetan con una causa acotada (`timeout`, `deadlock`, `duplicate`,
  `connection`, `memory`, `unexpected`). `service.name`/`service.version` viajan
  en el `Resource`, no como etiquetas.
- **Métricas (§8):** `erp.http.server.requests`, `erp.orders.paid`,
  `erp.orders.paid.duration_ms`, `erp.audit.outbox.age_seconds` (antigüedad del
  pendiente más viejo del outbox), `erp.import.failures` y
  `erp.process.memory.rss_bytes`.
- **Memoria acotada (riesgo 9):** temporality `DELTA`, batches de spans con
  `ERP_OTEL_MAX_SPANS` (2048) y cola acotada. Activar en el plan gratuito de
  Render (512 MB) es opt-in y conviene medir antes.
- **Cierre ordenado:** el shutdown de `main.ts` (enganchado junto a
  `enableShutdownHooks()`) desactiva las instrumentaciones y hace flush de
  providers OTel antes de salir el proceso.

### Documentación

- [ ] README con demo, GIF, stack, arquitectura y decisiones. — README actualizado con demo/stack/arquitectura/decisiones/limitaciones; falta GIF/video y URL de demo en vivo (requieren grabación y despliegue público).
- [x] `ERP.md` actualizado (este archivo).
- [x] `docs/ARCHITECTURE.md` con el diagrama y las decisiones.
- [x] `docs/API.md` con los endpoints (OpenAPI/Swagger ideal).

### Presentación

- [ ] Demo en vivo accesible sin registro.
- [x] Credenciales visibles en el login (cuando `DEMO_MODE=true`).
- [ ] Video corto (60–90 s) en el README por si la demo se cae.
- [ ] Repo con descripción y topics en GitHub.

---

## 12. Preguntas que un reclutador te hará (prepáralas)

Estas son las preguntas que este diseño te permite responder con seguridad. Escribe tus respuestas en `docs/ARCHITECTURE.md`:

1. ¿Cómo evitas sobreventa en pedidos concurrentes?
2. ¿Por qué `price_cents` como entero y no `float`?
3. ¿Qué pasa con una factura si cambias el precio de un producto?
4. ¿Cómo proteges las rutas de admin? ¿Lo verificas en frontend o backend?
5. ¿Por qué el cronjob hace `TRUNCATE` + seed y no `DROP DATABASE`?
6. ¿Cómo garantizas que el reset no corra en producción?
7. ¿Dónde guardas las credenciales de demo y por qué no en el código?
8. ¿Qué pasa si dos usuarios intentan comprar el último ítem a la vez?
9. ¿Cómo auditas quién creó una factura?
10. ¿Qué incluirías en la siguiente iteración y por qué?

---

## 13. Errores comunes a evitar

- ❌ Hardcodear credenciales o secretos.
- ❌ Usar `float` para dinero.
- ❌ `DELETE` físico de productos referenciados.
- ❌ Controlar roles solo en el frontend.
- ❌ `DROP DATABASE` en el cronjob.
- ❌ Concatenar SQL.
- ❌ Un README vacío o con solo "npm install && npm start".
- ❌ Incluir 15 módulos a medio terminar.
- ❌ No documentar las decisiones de diseño.

---

## 14. Roadmap (post-MVP)

- [ ] Multi-tenant con aislamiento por `tenant_id`.
- [ ] Reportes: ventas por mes, productos top, stock bajo mínimo.
- [x] Exportación de factura a PDF (`jsPDF` en `/erp/invoices/:id/print`).
- [ ] Webhooks / integración con pasarela de pago (Stripe test mode).
- [ ] Tests de integración con testcontainers o base de datos efímera.
- [ ] CI/CD con GitHub Actions (lint + test + deploy).

---

## 15. Importación masiva de productos (XLSX/CSV)

> Decisión añadida el 2026-12-26 al preguntarse por subir ~60.000 productos.

### Respuesta corta

Antes de este cambio el ERP solo permitía crear productos de uno en uno
(`POST /api/erp/products`); no existía bulk. Ahora sí, mediante un apartado
dedicado con: plantilla XLSX, validación local en el navegador, re-validación en
servidor, subida sin bloquear el request y procesamiento por lotes en la cola.

### Flujo de usuario (`/erp/products/import`, solo admin)

1. **Descargar plantilla**: `GET /api/erp/products/bulk/template` devuelve un
   XLSX (`Products` + `Instructions`). Cabecera: `SKU, NAME, DESCRIPTION,
   PRICE_CENTS, STOCK, MIN_STOCK, PRICE`. Hay 2 filas de ejemplo. También hay
   `?format=csv`.
2. **Elegir archivo (.xlsx/.csv)**: el navegador lo lee y valida **localmente**
   (mismas reglas que el servidor): cabecera, filas, duplicados dentro del
   archivo. Muestra conteos, una tabla de errores por fila (con `descargar
   reporte CSV`) y una vista previa de las filas válidas.
3. **Check against catalog** (opcional): `POST /api/erp/products/bulk/validate`
   re-valida en servidor y añade los SKU que ya existen en catálogo. No escribe
   nada.
4. **Elegir modo**:
   - `all_or_nothing` (default): si una fila es inválida, no se importa nada.
   - `valid_only`: se importan las filas válidas; las inválidas se reportan.
5. **Start import**: `POST /api/erp/products/bulk` → `202 { jobId }`.
6. **Seguimiento**: polling `GET /api/erp/products/bulk/jobs/:id` con barra de
   progreso (`processedRows / totalRows`), conteos (`inserted/skipped/invalid`)
   y errores devueltos por el servidor.

### Columnas y reglas

| Columna | Obligatoria | Regla |
|---|---|---|
| `SKU` | Sí | 1–40 chars, `^[A-Z0-9][A-Z0-9._-]*$`, se normaliza a MAYÚSCULAS. Único en archivo y catálogo. |
| `NAME` | Sí | 1–200 chars. |
| `DESCRIPTION` | No | ≤ 2000 chars. |
| `PRICE_CENTS` | Sí\* | Entero ≥ 0 (centavos). \*O usar `PRICE`. |
| `PRICE` | No | Decimal (`1250.00`); si `PRICE_CENTS` está vacío se convierte a centavos (`round(PRICE × 100)`). |
| `STOCK` | Sí | Entero ≥ 0. Genera movimiento `IN` inicial con el usuario autenticado. |
| `MIN_STOCK` | No | Entero ≥ 0, default 0. |

- Las columnas pueden reordenarse y se aceptan alias habituales (`CODIGO`,
  `NOMBRE`, `PRECIO`, `EXISTENCIAS`…). Las obligatorias: `SKU`, `NAME`,
  `STOCK` y precio (`PRICE_CENTS` o `PRICE`).
- **Existente = skipped**: nunca se sobrescriben SKU que ya existen (incluidos
  archivados). Reimportar el mismo archivo no duplica ni falla: los ya
  insertados pasan a `skipped` (idempotente).
- Sin tabla temporal: no se usa `CREATE TEMP TABLE` con `COPY` para mantener
  portabilidad con `pg-mem` (verify). El lote se persiste en
  `erp_import_job_rows` y se inserta por chunks (§ Rendimiento).

### Arquitectura (misma separación hexagonal)

- **Dominio/puerto**: `application/use-cases/catalog/product-bulk.validator.ts`
  (validación pura, sin Nest/TypeORM) y
  `application/ports/output/product-import-repository.port.ts`.
- **Caso de uso**: `ProductsUseCase.validateBulk` (valida reglas + duplicados +
  SKU existentes vía `ProductRepository.findExistingSkus`) y `bulkCreate`.
- **Adaptador de salida**: `TypeOrmProductImportRepository` (transacción única
  con chunks de `ERP_IMPORT_CHUNK_SIZE`, default 500, máx. 1000; `SET LOCAL
  statement_timeout` ampliado con `ERP_IMPORT_TXN_TIMEOUT_MS`, default 300 s;
  INSERT multi-fila con `RETURNING id, stock` + INSERT multi-fila de movimientos
  `IN`; ante un unique violation por carrera se reintenta fila a fila y los
  conflictos se cuentan `skipped`).
- **Orquestación**: `ErpProductsBulkService` + `ErpProductsBulkController`
  (`erp/products/bulk`, ruta propia para no chocar con `:id`). El job se
  registra en `erp_import_jobs` en la misma transacción que las filas, luego se
  encola `erp.products.bulk_import` con `jobId = import-<id>` (idempotente).
  Worker: re-valida el lote, inserta por chunks, actualiza progreso y registra
  auditoría `PRODUCT_BULK_IMPORT` (vía outbox).
- **Cola**: BullMQ si `REDIS_URL`; si no (dev/tests) la cola en memoria procesa
  síncronamente y el job queda `DONE` antes de responder `202`; el frontend
  hace polling igual.
- **F2-04 (H10/H11): colas resilientes y baratas** — el encolado tiene timeout
  de 3 s (`ERP_QUEUE_ENQUEUE_TIMEOUT_MS`): si Redis no responde, el `POST`
  responde `202` igual y el job queda `PENDING`. Un barrido lento
  (`ERP_IMPORT_SWEEP_MS`, default 10 min) reencola las importaciones `PENDING`
  de más de 2 min (`ERP_IMPORT_STALE_PENDING_MS`) y, al reconectar con Redis
  (`onOnline`), retoma las pendientes sin esperar al barrido. El worker espera
  en bloqueo largo (`drainDelay` 60 s) y solo se despierta con `kick()` tras el
  commit; `stalledInterval` sube a 300 s.
- **Worker**: tras terminar la importación registra `PRODUCT_BULK_IMPORT` en el
  outbox y llama a `kick()` para volcarlo al relay sin esperar al barrido.
- **Plantilla XLSX**: `erp-products-bulk.utils.ts` genera un ZIP `stored` + XML
  OOXML mínimo a mano (sin `exceljs` ni dependencias nuevas).
- **Frontend**: `erp-products-bulk-import.component.ts` +
  `bulk-import.validation.ts` (copia deliberada de las reglas para validar
  local) + `xlsx-reader.ts` (lee el XLSX en el navegador con `DecompressionStream`
  nativo + `DOMParser`; sin librerías) + `product-csv-parser.ts`.

### Rendimiento y límites (60.000 filas)

- Límite por archivo: `PRODUCT_BULK_MAX_ROWS = 100_000`; el frontend acepta
  hasta 30 MB por archivo.
- `BODY_LIMIT` (default `40mb`): Express corta en 100 KB por defecto; se
  configura en `main.ts` con `bodyParser: false` + `app.useBodyParser`.
- 60.000 filas ≈ 60.000 productos + 60.000 movimientos `IN`: con chunks de 500
  son ~120 INSERTs de productos y ~120 de movimientos (+ 120 SELECT de SKU
  existentes). Un solo `dataSource.transaction` evita 60.000 commits.
- El request HTTP NO espera la inserción: responde `202` tras persistir el lote
  (`erp_import_job_rows`, INSERT por lotes de 1000 filas).
- El worker lee las filas por páginas de 1000 (`ORDER BY idx LIMIT/OFFSET`).

### Env nuevas

| Variable | Default | Uso |
|---|---|---|
| `BODY_LIMIT` | `40mb` | Límite del body JSON/urlencoded (importación). |
| `ERP_IMPORT_CHUNK_SIZE` | `500` | Filas por INSERT batch (máx. 1000). |
| `ERP_IMPORT_TXN_TIMEOUT_MS` | `300000` | `SET LOCAL statement_timeout` de la transacción de importación. |
| `ERP_QUEUE_ENQUEUE_TIMEOUT_MS` | `3000` | Timeout de `queue.add`; con Redis caído el enqueue falla rápido y la importación queda `PENDING`. |
| `ERP_QUEUE_DRAIN_DELAY_MS` | `60000` | Espera bloqueante del worker entre ciclos (evita sondeo en reposo). |
| `ERP_QUEUE_STALLED_INTERVAL_MS` | `300000` | Intervalo de revisión de jobs `stalled`. |
| `ERP_IMPORT_SWEEP_MS` | `600000` | Barrido de importaciones `PENDING` huérfanas. |
| `ERP_IMPORT_STALE_PENDING_MS` | `120000` | Antigüedad mínima para reencolar una `PENDING`. |

### Tests

`npm run verify:erp` incluye checks de importación masiva (plantilla XLSX válida,
CSV, RBAC, validación con y sin catálogo, duplicados, 0 filas → 400, `202` con
jobId, worker `valid_only` y `all_or_nothing`, movimientos `IN` con actor,
historial de jobs y auditoría `PRODUCT_BULK_IMPORT`) y valida el reset idempotente
con 600 productos, 180 pedidos, facturas y movimientos conciliados.

### Lo que queda fuera (roadmap)

- Actualización/upsert de productos existentes desde el archivo (hoy existente
  = `skipped`, por seguridad).
- Importación de otros catálogos (clientes/proveedores).
- Reanudar un job tras caída a mitad de chunk (hoy: BullMQ reintenta el job
  completo y los SKU ya insertados pasan a `skipped`).

---

Última actualización: 2027-01-02
Autor: Edwing Gomez
Licencia: MIT
Estado de verificación: `npm run verify:erp` → conjunto vigente OK; build backend OK; seed con 600 productos, 180 pedidos y reportes poblados; CSV demo de 7.000 productos disponible; backup lógico integrado en el job de reset. Revalidar este estado con los comandos antes de publicar.
