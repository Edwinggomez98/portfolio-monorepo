# AGENTS.md

Guía breve para agentes que trabajen en este repo.

## Proyecto

Monorepo de portfolio personal con dos apps separadas:

- `frontend/` — Angular 19 + TailwindCSS (landing pública + zona privada)
- `backend/` — NestJS + TypeORM + PostgreSQL (API REST, JWT, Swagger)

Ambas siguen **Arquitectura Hexagonal** con **Vertical Slicing** (`public` / `private` en frontend; `application` / `domain` / `infrastructure` + `modules` por feature en backend).

No es un ERP: solo portfolio, auth y módulos acotados (`devices`, `saved-quotes`).

## Diseño del ERP

El diseño del ERP (objetivo, MVP, modelo de datos, reglas de negocio, seguridad, credenciales de demo, cronjob de reset, checklist y roadmap) vive en [`ERP.md`](./ERP.md). **Es un documento vivo y de referencia obligatoria:** antes de cualquier revisión, diseño, decisión técnica o cambio en el código, se debe consultar `ERP.md` y mantenerlo actualizado cuando se tome una decisión de diseño.

## Comandos (desde la raíz)

```bash
npm run install:all     # instalar dependencias de root, frontend y backend
npm run db:up           # levantar PostgreSQL con Docker
npm run dev             # frontend + backend en paralelo
npm run dev:all         # db + dev
npm run build:all       # build de ambas apps
npm run db:reset        # reiniciar DB (borra volumen)
```

## Convenciones

- **Backend**: el dominio no importa nada de NestJS/TypeORM. Los modelos viven en `domain/models`; las entidades ORM en `infrastructure/adapters/output/persistence/entities`; se conectan con mappers. La lógica va en `application/use-cases` y se expone vía controllers en `infrastructure/adapters/input/http/controllers`.
- **Frontend**: componentes en `application/`, tipos/modelos en `domain/`, llamadas HTTP en `infrastructure/services`. Estado con Angular Signals.
- **Imports**: respetar las rutas/aliases existentes; no mezclar capas.
- **Estilos**: TailwindCSS, mobile-first, soporte dark mode.
- **Validación**: DTOs con `class-validator` en backend.
- **Env**: no commitear `.env`; usar `.env.example` como referencia.

## Reglas para agentes

1. Explorar antes de editar; hacer cambios mínimos y acotados.
2. No romper la separación hexagonal (sin fugas de infraestructura al dominio).
3. Mantener nombres, estructura y patrones ya presentes en el código.
4. Verificar con build/lint/tests cuando sea posible antes de dar por terminado.
5. Responder al usuario en el idioma en que escribe.
