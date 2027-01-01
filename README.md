# Portfolio — Edwing Gomez

Monorepo con **Frontend (Angular 19 + TailwindCSS)** y **Backend (NestJS + PostgreSQL)**, ambos estructurados bajo **Arquitectura Hexagonal con Vertical Slicing**.

El frontend incluye una **landing page pública** como portfolio profesional con dark mode, slider de proyectos, sección de experiencia, habilidades y educación, además de un **ERP de demostración** en `/erp` (inventario, ventas, facturación, auditoría y reset semanal).

> 🌐 **Portfolio:** [portfolio-monorepo-two.vercel.app](https://portfolio-monorepo-two.vercel.app/) · [LinkedIn](https://www.linkedin.com/in/edwing-gomez-782a72289/) · [GitHub](https://github.com/Edwinggomez98)

---

## ERP de demostración

Módulo funcional en `/erp` pensado para mostrar criterio de negocio y arquitectura, no volumen de features. Especificación viva y checklist en [`ERP.md`](./ERP.md); decisiones técnicas en [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md); endpoints en [`docs/API.md`](./docs/API.md).

**Qué demuestra**

- **Auth y RBAC**: login con email o usuario (`admin` / `seller`), JWT propio del ERP (`ERP_JWT_SECRET`), contraseñas con bcrypt, roles `admin` y `seller`. El vendedor no ve facturas, auditoría ni puede mutar productos/estados.
- **Inventario atómico**: crear pedido bloquea filas con `SELECT ... FOR UPDATE`, valida stock, descuenta y registra movimiento `OUT` en una sola transacción. Stock insuficiente → `409` con detalle.
- **Libro mayor inmutable**: ajustes manuales `IN`/`OUT`, stock inicial, ventas y cancelaciones generan `erp_inventory_moves`; nunca se actualizan movimientos.
- **Máquina de estados**: `PENDING → PAID → SHIPPED`, `PENDING → CANCELLED`, `PAID → REFUNDED`. Transición inválida → `422`.
- **Facturación**: se emite solo al pasar a `PAID`, con numeración consecutiva de secuencia, snapshots de precio y totales congelados. Vista imprimible y descarga PDF (`jsPDF`) en `/erp/invoices/:id/print`.
- **Auditoría**: login, productos, ajustes de stock, pedidos, transiciones y emisión de factura con `userId`.
- **Reset semanal**: `.github/workflows/demo-maintenance.yml` (domingo 03:00 UTC y manual) hace backup → restore en Postgres temporal → comparación de conteos → cifrado → artefacto (30 días) → reset; si el dump, la restauración o los conteos fallan, no hay reset. También `backend/scripts/reset-demo.cron` (`NODE_ENV=demo`, `DB_SYNCHRONIZE=false`) con backup lógico previo (`pg_dump --format=custom` por conexión directa), `TRUNCATE` + seed (nunca `DROP DATABASE`), lock, destino autorizado (`ERP_RESET_DB_HOST/PORT/NAME`), guardrails (`NODE_ENV=production` bloquea siempre; exige `ALLOW_RESET=true`) e historial en `erp_job_runs`. Si el backup falla, el reset se aborta.
- **Staging e IaC**: `render.yaml` declara producción (`portfolio-api`, Starter) y staging (`portfolio-api-staging`, free, rama de Neon propia) con los secretos como `sync: false`; `frontend/vercel.json` enruta `/api/erp` por host (producción → API de producción, cualquier otro host → staging). `npm run verify:iac` valida ambos sin red.

**Credenciales de demo** (solo visibles en `/erp/login` si `DEMO_MODE=true`; se leen de `backend/.env`):

```env
DEMO_MODE=true
DEMO_PASSWORD=j3kl12j53425o
```

- Admin: `admin` (o `admin@erp.demo`) / contraseña de `DEMO_PASSWORD`
- Seller: `seller` (o `seller@erp.demo`) / contraseña de `DEMO_PASSWORD`

> Las credenciales mostradas son de una demo pública, no un secreto real. En un despliegue real: `DEMO_MODE=false`, contraseña y `ERP_JWT_SECRET` propios, y `ALLOW_RESET=false`.

**Verificación automatizada (sin Docker/Postgres)**

```bash
npm run verify:erp
npm run verify:iac   # render.yaml + rewrites por host de frontend/vercel.json
```

Compila el backend y ejecuta `scripts/verify-erp.js` contra `pg-mem` (Postgres en memoria): 129 checks de auth, RBAC, productos (listado paginado, búsqueda, summary, importación masiva XLSX/CSV), stock, pedidos atómicos, idempotencia HTTP (`Idempotency-Key`), outbox de auditoría, estados, facturas, auditoría, guardrails del job y del mantenimiento semanal (F2-06), rate limit y salud/redundancia.

**Probar el reset manualmente**

```bash
# Reset local sin backup (guardrails: ALLOW_RESET=true, NODE_ENV != production)
npm run erp:reset

# Reset con backup lógico previo (pg_dump --format=custom)
# En backend/.env: ERP_BACKUP_ENABLED=true y opcionalmente ERP_BACKUP_DIR=./backups

# Backup suelto y mantenimiento completo de la demo (F2-06; necesitan pg_dump/psql)
npm run erp:backup
npm run erp:demo-maintenance
```

**Limitaciones conocidas (MVP)**

- Access token de `1h` sin refresh token; en producción se recomienda bajar a `15m` + refresh o cookie `httpOnly`.
- La demo no tiene multi-tenant ni integración con pasarela de pago (roadmap en `ERP.md §14`).
- El backup lógico es local/archivo (el cron usa `/var/backups/erp`); subirlo a un bucket externo queda como mejora de infraestructura.
- El video/GIF del README y la demo pública desplegada quedan pendientes de grabación/despliegue.

---

## Arquitectura

### Principio general

Cada aplicación organiza su código en tres capas hexagonales (`application`, `domain`, `infrastructure`) distribuidas en slices verticales (`public`, `private`) según el nivel de acceso requerido.

```
src/
├── environments/       # Variables de entorno tipadas
├── public/             # Slice sin autenticación (landing, auth)
│   ├── application/    # Casos de uso / vistas / routing
│   ├── domain/         # Entidades, interfaces, reglas de negocio
│   └── infrastructure/ # Controladores, repos, adapters, servicios externos
├── private/            # Slice protegido (requiere auth)
│   ├── application/
│   ├── domain/
│   └── infrastructure/
└── shared/             # Código transversal (guards, pipes, utils)
```

---

### Frontend — Angular 19

> Hexagonal orientado a UI: las capas son presentacionales, no de negocio complejo.

```
frontend/src/
├── environments/
├── public/
│   ├── application/
│   │   ├── landing/        # Vistas y componentes de la landing page
│   │   ├── login-signup/   # Vistas de autenticación
│   │   └── public.routes.ts
│   ├── domain/
│   │   ├── models/         # Interfaces TypeScript del modelo (solo tipos)
│   │   └── types/
│   └── infrastructure/
│       ├── adapters/       # Adaptadores para APIs externas
│       ├── http/           # Configuración del cliente HTTP (HttpClient)
│       ├── services/       # Servicios de llamada a API
│       └── state/          # Gestión de estado (NgRx / signals)
├── private/
│   ├── application/
│   │   ├── dashboard/
│   │   ├── profile/
│   │   └── private.routes.ts
│   ├── domain/
│   │   ├── models/
│   │   └── types/
│   └── infrastructure/
│       ├── adapters/
│       ├── http/
│       ├── services/
│       └── state/
└── shared/
    ├── components/
    │   ├── header/         # Header fijo: logo, nav, toggle dark mode, botón CV
    │   └── footer/         # Footer: redes sociales, formulario de contacto
    ├── services/
    │   └── theme.service.ts  # Dark mode con Angular Signals + localStorage
    ├── directives/
    └── pipes/
```

#### Landing Page — Componentes de feature

```
public/application/landing/
├── landing-page.component.ts        # Componente orquestador
└── components/
    ├── hero/                        # Sección principal con métricas y CTA
    ├── experience/                  # Timeline laboral (Kumisoft & Arrsoft)
    ├── projects-slider/             # Carrusel de proyectos con miniaturas
    ├── skills/                      # Barras de progreso por categoría
    └── education/                   # Títulos académicos y certificaciones
```

---

### Backend — NestJS + PostgreSQL

> Hexagonal tradicional (Ports & Adapters): desacoplamiento total entre dominio e infraestructura.

```
backend/src/
├── environments/
├── application/
│   ├── dtos/           # DTOs de entrada con validación (class-validator)
│   ├── ports/
│   │   ├── input/      # Interfaces de casos de uso (command/query handlers)
│   │   └── output/     # Interfaces de repositorios y servicios externos
│   └── use-cases/      # Implementación de casos de uso
├── domain/
│   ├── exceptions/     # Excepciones de dominio
│   ├── models/         # Entidades de dominio puras (sin ORM)
│   ├── repositories/   # Interfaces (puertos) de repositorios
│   ├── services/       # Servicios de dominio
│   └── value-objects/  # Value objects inmutables
├── infrastructure/
│   ├── adapters/
│   │   ├── input/
│   │   │   └── http/
│   │   │       ├── controllers/    # Controladores NestJS
│   │   │       └── middlewares/
│   │   └── output/
│   │       └── persistence/
│   │           ├── entities/       # Entidades TypeORM
│   │           ├── mappers/        # Domain model ↔ ORM entity
│   │           └── repositories/  # Implementaciones de repositorios
│   ├── config/         # Configuración de módulos NestJS
│   └── modules/        # Módulos NestJS por feature
└── shared/
    ├── decorators/
    ├── filters/        # Exception filters globales
    ├── guards/         # Guards de autenticación/autorización
    ├── interceptors/
    └── pipes/
```

---

## Stack

| Capa       | Tecnología                                               |
|------------|----------------------------------------------------------|
| Frontend   | Angular 19, TypeScript 5.6, RxJS 7, TailwindCSS 3       |
| Estilos    | TailwindCSS (dark mode, responsive mobile-first)         |
| Estado     | Angular Signals (theme), RxJS                            |
| Backend    | NestJS 10, TypeScript 5.1, TypeORM 0.3                  |
| Base datos | PostgreSQL 15                                            |
| Auth       | JWT (Passport.js) + JWT propio del ERP        |
| Docs API   | Swagger (`@nestjs/swagger`) en `/api/docs`    |
| Deploy     | Docker Compose (dev)                                     |

---

## Requisitos

- Node.js >= 20
- npm >= 10
- Docker >= 24 (para PostgreSQL en desarrollo)

---

## Instalación

```bash
# Clonar el repo
git clone git@github.com:Edwinggomez98/portfolio-monorepo.git
cd portfolio-monorepo

# Instalar todas las dependencias
npm run install:all

# Configurar variables de entorno
cp .env.example .env
cp backend/.env.example backend/.env
```

---

## Desarrollo

```bash
# Levantar PostgreSQL + ambas apps en paralelo
npm run start

# Solo base de datos
npm run db:up

# Solo frontend (http://localhost:4200)
npm run frontend

# Solo backend (http://localhost:3000)
npm run backend
```

---

## Scripts disponibles (raíz)

| Script              | Descripción                                  |
|---------------------|----------------------------------------------|
| `npm run install:all` | Instala dependencias de raíz, frontend y backend |
| `npm run start`       | Levanta DB + frontend + backend              |
| `npm run dev`         | Frontend + backend en paralelo (sin DB)      |
| `npm run frontend`    | Solo Angular                                 |
| `npm run backend`     | Solo NestJS en modo watch                    |
| `npm run build:all`   | Build de producción de ambos                 |
| `npm run verify:erp`  | Compila backend y corre 94 checks e2e del ERP con `pg-mem` |
| `npm run erp:reset`   | Ejecuta reset + seed de la demo (requiere `.env` y guardrails) |
| `npm run db:up`       | Levanta PostgreSQL con Docker Compose        |
| `npm run db:down`     | Detiene los contenedores                     |
| `npm run db:reset`    | Elimina volúmenes y reinicia la DB           |
