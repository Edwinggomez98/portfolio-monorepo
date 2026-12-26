# ERP Demo - Documentación Técnica

> ⚠️ **DOCUMENTO OBSOLETO (2026-12-26).** Este archivo es el *blueprint* original
> del ERP antes de implementarse (multi-tenant, warehouses, UUIDs, NgRx, 5 roles
> — nada de eso existe en el código). **No refleja el sistema actual.**
> La referencia vigente es:
> - [`ERP.md`](../ERP.md) — diseño y checklist del ERP implementado.
> - [`ARCHITECTURE.md`](./ARCHITECTURE.md) — arquitectura real.
> - [`API.md`](./API.md) — endpoints reales.
> - [`REVIEW.md`](./REVIEW.md) — revisión de diciembre 2026.
> Se conserva por trazabilidad del diseño; no usar como referencia técnica.

## Resumen del Proyecto

Añadir una pestaña `/erp` al portfolio existente con un **ERP de demostración** funcional que muestre capacidades full-stack: Angular 19 + NgRx + Tailwind (frontend) y NestJS + TypeORM + PostgreSQL (backend), siguiendo la **arquitectura hexagonal por vertical slice** ya establecida en el repositorio.

---

## 1. Entidades y Modelo de Datos

### 1.1 Diagrama Entidad-Relación (Mermaid)

```mermaid
erDiagram
    TENANT ||--o{ USER : has
    TENANT ||--o{ WAREHOUSE : has
    TENANT ||--o{ PRODUCT : has
    TENANT ||--o{ CUSTOMER : has
    TENANT ||--o{ SUPPLIER : has
    TENANT ||--o{ SALES_ORDER : has
    TENANT ||--o{ PURCHASE_ORDER : has
    TENANT ||--o{ CASH_MOVEMENT : has
    TENANT ||--o{ SHIPMENT : has

    USER {
        uuid id PK
        uuid tenant_id FK
        string email UK
        string password_hash
        string full_name
        enum role: admin|manager|sales|warehouse|accountant
        boolean is_active
        timestamp created_at
        timestamp updated_at
    }

    WAREHOUSE {
        uuid id PK
        uuid tenant_id FK
        string code UK
        string name
        string address
        boolean is_default
        boolean is_active
        timestamp created_at
    }

    PRODUCT {
        uuid id PK
        uuid tenant_id FK
        string sku UK
        string name
        string description
        enum type: product|service|raw_material
        uuid category_id FK
        uuid unit_id FK
        decimal cost_price
        decimal sale_price
        decimal min_stock
        decimal max_stock
        boolean track_stock
        boolean is_active
        timestamp created_at
        timestamp updated_at
    }

    PRODUCT_CATEGORY {
        uuid id PK
        uuid tenant_id FK
        string name
        uuid parent_id FK
        boolean is_active
    }

    UNIT_OF_MEASURE {
        uuid id PK
        uuid tenant_id FK
        string code UK
        string name
        string symbol
    }

    CUSTOMER {
        uuid id PK
        uuid tenant_id FK
        string code UK
        string name
        string tax_id
        string email
        string phone
        string address
        string city
        string country
        decimal credit_limit
        enum payment_terms: immediate|net15|net30|net60
        boolean is_active
        timestamp created_at
        timestamp updated_at
    }

    SUPPLIER {
        uuid id PK
        uuid tenant_id FK
        string code UK
        string name
        string tax_id
        string email
        string phone
        string address
        string city
        string country
        enum payment_terms: immediate|net15|net30|net60
        boolean is_active
        timestamp created_at
        timestamp updated_at
    }

    SALES_ORDER {
        uuid id PK
        uuid tenant_id FK
        string number UK
        uuid customer_id FK
        uuid warehouse_id FK
        enum status: draft|confirmed|partial|delivered|invoiced|cancelled
        date order_date
        date delivery_date
        decimal subtotal
        decimal tax_amount
        decimal discount_amount
        decimal total
        string notes
        uuid created_by FK
        timestamp created_at
        timestamp updated_at
    }

    SALES_ORDER_LINE {
        uuid id PK
        uuid sales_order_id FK
        uuid product_id FK
        string description
        decimal quantity
        decimal unit_price
        decimal discount_pct
        decimal tax_pct
        decimal line_total
        decimal delivered_qty
        decimal invoiced_qty
    }

    PURCHASE_ORDER {
        uuid id PK
        uuid tenant_id FK
        string number UK
        uuid supplier_id FK
        uuid warehouse_id FK
        enum status: draft|sent|partial|received|invoiced|cancelled
        date order_date
        date expected_date
        decimal subtotal
        decimal tax_amount
        decimal total
        string notes
        uuid created_by FK
        timestamp created_at
        timestamp updated_at
    }

    PURCHASE_ORDER_LINE {
        uuid id PK
        uuid purchase_order_id FK
        uuid product_id FK
        string description
        decimal quantity
        decimal unit_price
        decimal tax_pct
        decimal line_total
        decimal received_qty
        decimal invoiced_qty
    }

    INVENTORY_MOVEMENT {
        uuid id PK
        uuid tenant_id FK
        uuid product_id FK
        uuid warehouse_id FK
        enum type: in|out|transfer|adjustment
        enum reference_type: sales_order|purchase_order|transfer|adjustment|initial
        uuid reference_id
        decimal quantity
        decimal unit_cost
        string notes
        uuid created_by FK
        timestamp created_at
    }

    STOCK_LEVEL {
        uuid id PK
        uuid tenant_id FK
        uuid product_id FK
        uuid warehouse_id FK
        decimal quantity_on_hand
        decimal quantity_reserved
        decimal quantity_available
        timestamp updated_at
    }

    CASH_ACCOUNT {
        uuid id PK
        uuid tenant_id FK
        string code UK
        string name
        enum type: cash|bank|card|digital
        string currency
        decimal initial_balance
        boolean is_active
    }

    CASH_MOVEMENT {
        uuid id PK
        uuid tenant_id FK
        uuid cash_account_id FK
        enum type: income|expense|transfer
        enum status: pending|cleared|reconciled
        date date
        decimal amount
        string description
        uuid reference_id
        enum reference_type: sales_invoice|purchase_invoice|manual|transfer
        uuid created_by FK
        timestamp created_at
    }

    SHIPMENT {
        uuid id PK
        uuid tenant_id FK
        uuid sales_order_id FK
        uuid warehouse_id FK
        string tracking_number
        enum carrier: internal|dhl|fedex|ups|correos|other
        enum status: prepared|shipped|in_transit|delivered|returned
        date shipped_date
        date delivered_date
        string address
        decimal weight
        decimal volume
        string notes
        uuid created_by FK
        timestamp created_at
        timestamp updated_at
    }

    SHIPMENT_LINE {
        uuid id PK
        uuid shipment_id FK
        uuid sales_order_line_id FK
        decimal quantity
    }
```

### 1.2 Entidades Core (TypeORM)

| Entidad | Tabla | Descripción |
|---------|-------|-------------|
| `Tenant` | `tenants` | Multi-tenancy (aislamiento de datos por empresa) |
| `User` | `users` | Usuarios con roles RBAC |
| `Warehouse` | `warehouses` | Almacenes/ubicaciones físicas |
| `ProductCategory` | `product_categories` | Categorías jerárquicas de productos |
| `UnitOfMeasure` | `units_of_measure` | Unidades de medida (UD, KG, M, L, etc.) |
| `Product` | `products` | Maestros de productos/servicios |
| `Customer` | `customers` | Clientes (cuentas por cobrar) |
| `Supplier` | `suppliers` | Proveedores (cuentas por pagar) |
| `SalesOrder` | `sales_orders` | Órdenes de venta (cabecera) |
| `SalesOrderLine` | `sales_order_lines` | Líneas de orden de venta |
| `PurchaseOrder` | `purchase_orders` | Órdenes de compra (cabecera) |
| `PurchaseOrderLine` | `purchase_order_lines` | Líneas de orden de compra |
| `InventoryMovement` | `inventory_movements` | Kardex / movimientos de stock |
| `StockLevel` | `stock_levels` | Stock actual por producto/almacén (vista materializada) |
| `CashAccount` | `cash_accounts` | Cuentas de caja/banco |
| `CashMovement` | `cash_movements` | Movimientos de tesorería |
| `Shipment` | `shipments` | Envíos/entregas |
| `ShipmentLine` | `shipment_lines` | Líneas de envío |

---

## 2. Relaciones y Reglas de Integridad

### 2.1 Relaciones Principales

| Origen | Destino | Tipo | Cardinalidad | OnDelete |
|--------|---------|------|--------------|----------|
| Tenant | User | 1:N | 1 tenant → N users | CASCADE |
| Tenant | Warehouse | 1:N | 1 tenant → N warehouses | CASCADE |
| Tenant | Product | 1:N | 1 tenant → N products | CASCADE |
| Tenant | Customer | 1:N | 1 tenant → N customers | CASCADE |
| Tenant | Supplier | 1:N | 1 tenant → N suppliers | CASCADE |
| Tenant | SalesOrder | 1:N | 1 tenant → N sales_orders | CASCADE |
| Tenant | PurchaseOrder | 1:N | 1 tenant → N purchase_orders | CASCADE |
| Tenant | CashAccount | 1:N | 1 tenant → N cash_accounts | CASCADE |
| Tenant | Shipment | 1:N | 1 tenant → N shipments | CASCADE |
| ProductCategory | ProductCategory | 1:N | Jerarquía (parent_id) | SET NULL |
| Product | ProductCategory | N:1 | N products → 1 category | SET NULL |
| Product | UnitOfMeasure | N:1 | N products → 1 unit | SET NULL |
| SalesOrder | Customer | N:1 | N orders → 1 customer | RESTRICT |
| SalesOrder | Warehouse | N:1 | N orders → 1 warehouse | RESTRICT |
| SalesOrderLine | SalesOrder | N:1 | N lines → 1 order | CASCADE |
| SalesOrderLine | Product | N:1 | N lines → 1 product | RESTRICT |
| PurchaseOrder | Supplier | N:1 | N orders → 1 supplier | RESTRICT |
| PurchaseOrder | Warehouse | N:1 | N orders → 1 warehouse | RESTRICT |
| PurchaseOrderLine | PurchaseOrder | N:1 | N lines → 1 order | CASCADE |
| PurchaseOrderLine | Product | N:1 | N lines → 1 product | RESTRICT |
| InventoryMovement | Product | N:1 | N movements → 1 product | RESTRICT |
| InventoryMovement | Warehouse | N:1 | N movements → 1 warehouse | RESTRICT |
| StockLevel | Product | N:1 | 1 stock_level por product/warehouse | CASCADE |
| StockLevel | Warehouse | N:1 | 1 stock_level por product/warehouse | CASCADE |
| CashMovement | CashAccount | N:1 | N movements → 1 account | RESTRICT |
| Shipment | SalesOrder | N:1 | N shipments → 1 order | RESTRICT |
| Shipment | Warehouse | N:1 | N shipments → 1 warehouse | RESTRICT |
| ShipmentLine | Shipment | N:1 | N lines → 1 shipment | CASCADE |
| ShipmentLine | SalesOrderLine | N:1 | N lines → 1 order_line | RESTRICT |

### 2.2 Constraints Únicos por Tenant

```sql
-- Ejemplos de índices únicos compuestos (tenant_id + código)
CREATE UNIQUE INDEX ux_warehouse_tenant_code ON warehouses (tenant_id, code);
CREATE UNIQUE INDEX ux_product_tenant_sku ON products (tenant_id, sku);
CREATE UNIQUE INDEX ux_customer_tenant_code ON customers (tenant_id, code);
CREATE UNIQUE INDEX ux_supplier_tenant_code ON suppliers (tenant_id, code);
CREATE UNIQUE INDEX ux_sales_order_tenant_number ON sales_orders (tenant_id, number);
CREATE UNIQUE INDEX ux_purchase_order_tenant_number ON purchase_orders (tenant_id, number);
CREATE UNIQUE INDEX ux_cash_account_tenant_code ON cash_accounts (tenant_id, code);
CREATE UNIQUE INDEX ux_stock_level_tenant_product_warehouse ON stock_levels (tenant_id, product_id, warehouse_id);
```

---

## 3. Reglas de Negocio (Domain Rules)

### 3.1 Productos e Inventario

| Regla | Descripción |
|-------|-------------|
| **RN-PROD-001** | SKU único por tenant. No se permite duplicado. |
| **RN-PROD-002** | Productos tipo `service` no tienen stock (`track_stock = false` forzado). |
| **RN-PROD-003** | `min_stock` ≤ `max_stock` si ambos definidos. |
| **RN-PROD-004** | Precio de costo ≥ 0. Precio de venta ≥ 0. |
| **RN-STK-001** | Stock disponible = `quantity_on_hand - quantity_reserved`. Nunca negativo para productos con `track_stock = true`. |
| **RN-STK-002** | Al confirmar orden de venta: reservar stock (`quantity_reserved += qty`). |
| **RN-STK-003** | Al entregar (shipment): `quantity_on_hand -= qty`, `quantity_reserved -= qty`. |
| **RN-STK-004** | Al recibir orden de compra: `quantity_on_hand += qty`. |
| **RN-STK-005** | Transferencia entre almacenes: salida en origen, entrada en destino (misma transacción). |
| **RN-STK-006** | Ajuste de inventario: genera movimiento tipo `adjustment` y actualiza `quantity_on_hand`. |

### 3.2 Clientes y Ventas

| Regla | Descripción |
|-------|-------------|
| **RN-CLI-001** | Código de cliente único por tenant. |
| **RN-CLI-002** | Límite de crédito: suma de facturas pendientes + órdenes confirmadas no facturadas ≤ `credit_limit`. Bloquear confirmación si se excede. |
| **RN-SAL-001** | Estados válidos de SalesOrder: `draft → confirmed → partial → delivered → invoiced` (o `cancelled` en cualquier momento desde `draft/confirmed`). |
| **RN-SAL-002** | No se puede confirmar orden sin líneas. |
| **RN-SAL-003** | No se puede confirmar si no hay stock disponible (salvo backorder permitido por config). |
| **RN-SAL-004** | Entrega parcial permitida: genera shipment con qty ≤ pendiente. Orden pasa a `partial`. |
| **RN-SAL-005** | Facturación: solo órdenes `delivered` o `partial` con todo entregado. Genera movimiento de caja tipo `income`. |
| **RN-SAL-006** | Cancelación: libera stock reservado. Solo si no hay shipments ni facturas asociadas. |

### 3.3 Proveedores y Compras

| Regla | Descripción |
|-------|-------------|
| **RN-SUP-001** | Código de proveedor único por tenant. |
| **RN-PUR-001** | Estados válidos: `draft → sent → partial → received → invoiced` (o `cancelled`). |
| **RN-PUR-002** | Recepción parcial permitida: actualiza stock, orden pasa a `partial`. |
| **RN-PUR-003** | Facturación de compra: genera movimiento de caja tipo `expense`. |

### 3.4 Caja y Tesorería

| Regla | Descripción |
|-------|-------------|
| **RN-CSH-001** | Cada tenant tiene al menos una cuenta de caja activa. |
| **RN-CSH-002** | Saldo actual = `initial_balance + Σ(income) - Σ(expense)` de movimientos `cleared`. |
| **RN-CSH-003** | Transferencia entre cuentas: 2 movimientos (expense en origen, income en destino) mismo `reference_id`. |
| **RN-CSH-004** | Conciliación: solo movimientos `pending` → `cleared` → `reconciled`. |
| **RN-CSH-005** | Factura de venta cobrada → movimiento `income` `cleared` automático. |
| **RN-CSH-006** | Factura de compra pagada → movimiento `expense` `cleared` automático. |

### 3.5 Envíos

| Regla | Descripción |
|-------|-------------|
| **RN-SHP-001** | Shipment solo se crea desde orden de venta `confirmed` o `partial`. |
| **RN-SHP-002** | Qty en shipment ≤ qty pendiente de entregar en cada línea. |
| **RN-SHP-003** | Al marcar `delivered`: actualiza `delivered_qty` en SalesOrderLine y stock. |
| **RN-SHP-004** | Tracking number único por tenant (si se informa). |

### 3.6 Multi-Tenancy & Seguridad

| Regla | Descripción |
|-------|-------------|
| **RN-MLT-001** | Todas las queries filtran por `tenant_id` (Row Level Security o query filter global). |
| **RN-MLT-002** | Usuario solo ve datos de su `tenant_id` (claim en JWT). |
| **RN-RBAC-001** | Roles: `admin` (todo), `manager` (lectura/escritura todo), `sales` (clientes, ventas, envíos), `warehouse` (productos, stock, compras, envíos), `accountant` (caja, facturación, reportes). |
| **RN-RBAC-002** | `admin` puede gestionar usuarios y configuración de tenant. |

---

## 4. Pantallas (Frontend - Angular 19 + NgRx + Tailwind)

### 4.1 Estructura de Rutas `/erp`

```
/erp                                    → Dashboard (resumen KPIs)
/erp/dashboard                          → Dashboard principal
/erp/products                           → Listado de productos
/erp/products/new                       → Crear producto
/erp/products/:id                       → Detalle/Editar producto
/erp/products/:id/stock                 → Historial de stock (kardex)
/erp/inventory                          → Stock actual por almacén
/erp/inventory/movements                → Movimientos de inventario
/erp/inventory/adjustments              → Ajustes de inventario
/erp/inventory/transfers                → Transferencias entre almacenes
/erp/customers                          → Listado de clientes
/erp/customers/new                      → Crear cliente
/erp/customers/:id                      → Detalle cliente (historial, crédito)
/erp/sales                              → Listado órdenes de venta
/erp/sales/new                          → Nueva orden de venta
/erp/sales/:id                          → Detalle orden (líneas, envíos, facturas)
/erp/sales/:id/ship                     → Crear envío desde orden
/erp/purchases                          → Listado órdenes de compra
/erp/purchases/new                      → Nueva orden de compra
/erp/purchases/:id                      → Detalle orden (líneas, recepciones)
/erp/purchases/:id/receive              → Recepción de mercancía
/erp/suppliers                          → Listado proveedores
/erp/suppliers/new                      → Crear proveedor
/erp/suppliers/:id                      → Detalle proveedor
/erp/cash                               → Tesorería (cuentas, movimientos)
/erp/cash/accounts                      → Cuentas de caja/banco
/erp/cash/movements                     → Movimientos (filtros, conciliación)
/erp/cash/reconcile                     → Conciliación bancaria
/erp/shipments                          → Listado envíos
/erp/shipments/:id                      → Detalle envío (tracking, líneas)
/erp/reports                            → Reportes
/erp/reports/stock                      → Stock bajo mínimo, valorizado
/erp/reports/sales                      → Ventas por período, cliente, producto
/erp/reports/purchases                  → Compras por proveedor, producto
/erp/reports/cashflow                   → Flujo de caja
/erp/settings                           → Configuración
/erp/settings/warehouses                → Almacenes
/erp/settings/categories                → Categorías productos
/erp/settings/units                     → Unidades de medida
/erp/settings/users                     → Usuarios y roles (solo admin)
/erp/settings/numbering                 → Series numéricas
```

### 4.2 Componentes Principales por Vertical Slice

```
src/
├── erp/
│   ├── dashboard/
│   │   ├── components/
│   │   │   ├── kpi-cards/
│   │   │   ├── sales-chart/
│   │   │   ├── stock-alerts/
│   │   │   └── cashflow-summary/
│   │   ├── store/
│   │   │   ├── dashboard.actions.ts
│   │   │   ├── dashboard.effects.ts
│   │   │   ├── dashboard.reducer.ts
│   │   │   └── dashboard.selectors.ts
│   │   └── dashboard-page.component.ts
│   │
│   ├── products/
│   │   ├── components/
│   │   │   ├── product-list/
│   │   │   ├── product-form/
│   │   │   ├── product-card/
│   │   │   └── stock-history/
│   │   ├── store/
│   │   └── product-page.component.ts
│   │
│   ├── inventory/
│   │   ├── components/
│   │   │   ├── stock-level-table/
│   │   │   ├── movement-list/
│   │   │   ├── adjustment-form/
│   │   │   └── transfer-form/
│   │   ├── store/
│   │   └── inventory-page.component.ts
│   │
│   ├── customers/
│   │   ├── components/
│   │   │   ├── customer-list/
│   │   │   ├── customer-form/
│   │   │   └── customer-detail/
│   │   ├── store/
│   │   └── customers-page.component.ts
│   │
│   ├── sales/
│   │   ├── components/
│   │   │   ├── sales-order-list/
│   │   │   ├── sales-order-form/
│   │   │   ├── sales-order-detail/
│   │   │   ├── line-editor/
│   │   │   └── shipment-wizard/
│   │   ├── store/
│   │   └── sales-page.component.ts
│   │
│   ├── purchases/
│   │   ├── components/
│   │   │   ├── purchase-order-list/
│   │   │   ├── purchase-order-form/
│   │   │   ├── purchase-order-detail/
│   │   │   └── receive-wizard/
│   │   ├── store/
│   │   └── purchases-page.component.ts
│   │
│   ├── suppliers/
│   │   ├── components/
│   │   │   ├── supplier-list/
│   │   │   ├── supplier-form/
│   │   │   └── supplier-detail/
│   │   ├── store/
│   │   └── suppliers-page.component.ts
│   │
│   ├── cash/
│   │   ├── components/
│   │   │   ├── account-list/
│   │   │   ├── account-form/
│   │   │   ├── movement-list/
│   │   │   ├── movement-form/
│   │   │   └── reconcile-wizard/
│   │   ├── store/
│   │   └── cash-page.component.ts
│   │
│   ├── shipments/
│   │   ├── components/
│   │   │   ├── shipment-list/
│   │   │   ├── shipment-detail/
│   │   │   └── tracking-input/
│   │   ├── store/
│   │   └── shipments-page.component.ts
│   │
│   ├── reports/
│   │   ├── components/
│   │   │   ├── report-filters/
│   │   │   ├── stock-report/
│   │   │   ├── sales-report/
│   │   │   ├── purchases-report/
│   │   │   └── cashflow-report/
│   │   ├── store/
│   │   └── reports-page.component.ts
│   │
│   ├── settings/
│   │   ├── components/
│   │   │   ├── warehouse-manager/
│   │   │   ├── category-manager/
│   │   │   ├── unit-manager/
│   │   │   ├── user-manager/
│   │   │   └── numbering-manager/
│   │   ├── store/
│   │   └── settings-page.component.ts
│   │
│   ├── shared/
│   │   ├── components/
│   │   │   ├── erp-layout/
│   │   │   ├── erp-sidebar/
│   │   │   ├── erp-header/
│   │   │   ├── data-table/
│   │   │   ├── filter-bar/
│   │   │   ├── pagination/
│   │   │   ├── modal/
│   │   │   ├── toast/
│   │   │   └── confirm-dialog/
│   │   ├── services/
│   │   │   ├── erp-api.service.ts
│   │   │   ├── tenant.service.ts
│   │   │   └── numbering.service.ts
│   │   ├── guards/
│   │   │   └── erp-auth.guard.ts
│   │   └── interceptors/
│   │       └── tenant.interceptor.ts
│   │
│   └── erp.routes.ts
```

### 4.3 Estado NgRx por Slice

Cada vertical slice tiene su propio store aislado:

```typescript
// Ejemplo: products/store/products.state.ts
export interface ProductsState {
  entities: Record<string, Product>;
  ids: string[];
  loading: boolean;
  error: string | null;
  filters: ProductFilters;
  pagination: PaginationState;
  selectedId: string | null;
}

// Selectors memoizados
export const selectAllProducts = createSelector(
  selectProductsEntities,
  selectProductsIds,
  (entities, ids) => ids.map(id => entities[id])
);
```

---

## 5. Endpoints API (Backend - NestJS + TypeORM)

### 5.1 Convenciones

- **Base path**: `/api/v1/erp`
- **Auth**: JWT Bearer token (header `Authorization`)
- **Tenant**: Header `X-Tenant-ID` o claim en JWT
- **Paginación**: `?page=1&limit=20&sort=createdAt:desc`
- **Filtros**: `?filter[field]=value&filter[field][$gte]=100`
- **Respuesta estándar**:
  ```json
  {
    "data": [],
    "meta": { "page": 1, "limit": 20, "total": 100, "totalPages": 5 }
  }
  ```
- **Errores**: RFC 7807 Problem Details

### 5.2 Endpoints por Módulo

#### **Dashboard**
| Método | Endpoint | Descripción |
|--------|----------|-------------|
| GET | `/dashboard/kpis` | KPIs principales (ventas mes, órdenes pendientes, stock bajo, caja) |
| GET | `/dashboard/charts/sales` | Ventas últimos 12 meses |
| GET | `/dashboard/charts/stock` | Top 10 productos por stock |
| GET | `/dashboard/charts/cashflow` | Flujo caja últimos 30 días |

#### **Productos** (`/products`)
| Método | Endpoint | Descripción |
|--------|----------|-------------|
| GET | `/products` | Listado paginado con filtros |
| GET | `/products/:id` | Detalle producto |
| POST | `/products` | Crear producto |
| PATCH | `/products/:id` | Actualizar producto |
| DELETE | `/products/:id` | Soft delete (is_active=false) |
| GET | `/products/:id/stock` | Stock por almacén |
| GET | `/products/:id/movements` | Kardex (movimientos) |
| POST | `/products/:id/adjust` | Ajuste de inventario |
| POST | `/products/import` | Importación CSV/Excel |

#### **Inventario** (`/inventory`)
| Método | Endpoint | Descripción |
|--------|----------|-------------|
| GET | `/inventory/stock` | Stock actual consolidado |
| GET | `/inventory/movements` | Movimientos globales |
| POST | `/inventory/adjustments` | Crear ajuste |
| POST | `/inventory/transfers` | Transferencia entre almacenes |
| GET | `/inventory/low-stock` | Productos bajo mínimo |
| GET | `/inventory/valuation` | Valoración de inventario (FIFO/Promedio) |

#### **Clientes** (`/customers`)
| Método | Endpoint | Descripción |
|--------|----------|-------------|
| GET | `/customers` | Listado paginado |
| GET | `/customers/:id` | Detalle + historial ventas + crédito |
| POST | `/customers` | Crear cliente |
| PATCH | `/customers/:id` | Actualizar |
| DELETE | `/customers/:id` | Soft delete |
| GET | `/customers/:id/credit-status` | Estado de crédito actual |

#### **Ventas** (`/sales-orders`)
| Método | Endpoint | Descripción |
|--------|----------|-------------|
| GET | `/sales-orders` | Listado con filtros (estado, cliente, fechas) |
| GET | `/sales-orders/:id` | Detalle con líneas, envíos, facturas |
| POST | `/sales-orders` | Crear borrador |
| PATCH | `/sales-orders/:id` | Actualizar borrador |
| POST | `/sales-orders/:id/confirm` | Confirmar (reserva stock) |
| POST | `/sales-orders/:id/cancel` | Cancelar (libera stock) |
| POST | `/sales-orders/:id/ship` | Crear envío (wizard) |
| POST | `/sales-orders/:id/invoice` | Facturar |
| GET | `/sales-orders/:id/print` | PDF orden de venta |

#### **Compras** (`/purchase-orders`)
| Método | Endpoint | Descripción |
|--------|----------|-------------|
| GET | `/purchase-orders` | Listado con filtros |
| GET | `/purchase-orders/:id` | Detalle con líneas, recepciones |
| POST | `/purchase-orders` | Crear borrador |
| PATCH | `/purchase-orders/:id` | Actualizar borrador |
| POST | `/purchase-orders/:id/send` | Marcar como enviada |
| POST | `/purchase-orders/:id/receive` | Recepción (parcial/total) |
| POST | `/purchase-orders/:id/cancel` | Cancelar |
| POST | `/purchase-orders/:id/invoice` | Facturar compra |
| GET | `/purchase-orders/:id/print` | PDF orden de compra |

#### **Proveedores** (`/suppliers`)
| Método | Endpoint | Descripción |
|--------|----------|-------------|
| GET | `/suppliers` | Listado paginado |
| GET | `/suppliers/:id` | Detalle + historial compras |
| POST | `/suppliers` | Crear |
| PATCH | `/suppliers/:id` | Actualizar |
| DELETE | `/suppliers/:id` | Soft delete |

#### **Caja/Tesorería** (`/cash`)
| Método | Endpoint | Descripción |
|--------|----------|-------------|
| GET | `/cash/accounts` | Listado cuentas |
| POST | `/cash/accounts` | Crear cuenta |
| PATCH | `/cash/accounts/:id` | Actualizar |
| GET | `/cash/accounts/:id/balance` | Saldo actual |
| GET | `/cash/movements` | Listado movimientos (filtros: cuenta, tipo, estado, fechas) |
| POST | `/cash/movements` | Crear movimiento manual |
| POST | `/cash/movements/:id/clear` | Marcar como cleared |
| POST | `/cash/movements/:id/reconcile` | Conciliar |
| POST | `/cash/transfers` | Transferencia entre cuentas |
| GET | `/cash/reconciliation/:accountId` | Pendientes de conciliar |

#### **Envíos** (`/shipments`)
| Método | Endpoint | Descripción |
|--------|----------|-------------|
| GET | `/shipments` | Listado con filtros |
| GET | `/shipments/:id` | Detalle con líneas |
| POST | `/shipments` | Crear desde orden de venta |
| PATCH | `/shipments/:id` | Actualizar (tracking, transportista) |
| POST | `/shipments/:id/deliver` | Marcar entregado |
| POST | `/shipments/:id/return` | Devolución |
| GET | `/shipments/:id/label` | Etiqueta de envío (PDF) |

#### **Reportes** (`/reports`)
| Método | Endpoint | Descripción |
|--------|----------|-------------|
| GET | `/reports/stock` | Stock valorizado, bajo mínimo, sin movimiento |
| GET | `/reports/sales` | Ventas por período/cliente/producto/vendedor |
| GET | `/reports/purchases` | Compras por proveedor/producto |
| GET | `/reports/cashflow` | Flujo de caja (entradas/salidas por cuenta) |
| GET | `/reports/ar-aging` | Antigüedad de saldos clientes |
| GET | `/reports/ap-aging` | Antigüedad de saldos proveedores |
| GET | `/reports/gross-margin` | Margen bruto por producto/categoría |

#### **Configuración** (`/settings`)
| Método | Endpoint | Descripción |
|--------|----------|-------------|
| GET | `/settings/warehouses` | Listado almacenes |
| POST | `/settings/warehouses` | Crear almacén |
| PATCH | `/settings/warehouses/:id` | Actualizar |
| GET | `/settings/categories` | Categorías (árbol) |
| POST | `/settings/categories` | Crear categoría |
| GET | `/settings/units` | Unidades de medida |
| POST | `/settings/units` | Crear unidad |
| GET | `/settings/users` | Usuarios del tenant |
| POST | `/settings/users` | Invitar usuario |
| PATCH | `/settings/users/:id` | Cambiar rol/estado |
| GET | `/settings/numbering` | Series numéricas |
| PATCH | `/settings/numbering/:type` | Actualizar contador |

---

## 6. Arquitectura Hexagonal por Vertical Slice

### 6.1 Estructura de Carpetas Backend (por módulo)

```
src/
├── erp/
│   ├── products/
│   │   ├── domain/
│   │   │   ├── models/
│   │   │   │   ├── product.model.ts
│   │   │   │   ├── product-category.model.ts
│   │   │   │   └── unit-of-measure.model.ts
│   │   │   ├── repositories/
│   │   │   │   ├── product.repository.port.ts
│   │   │   │   ├── product-category.repository.port.ts
│   │   │   │   └── unit-of-measure.repository.port.ts
│   │   │   ├── services/
│   │   │   │   ├── product-pricing.service.ts
│   │   │   │   └── stock-reservation.service.ts
│   │   │   ├── events/
│   │   │   │   ├── product-created.event.ts
│   │   │   │   ├── stock-adjusted.event.ts
│   │   │   │   └── product-deactivated.event.ts
│   │   │   └── exceptions/
│   │   │       ├── product-not-found.exception.ts
│   │   │       ├── duplicate-sku.exception.ts
│   │   │       └── insufficient-stock.exception.ts
│   │   ├── application/
│   │   │   ├── ports/
│   │   │   │   ├── input/
│   │   │   │   │   ├── create-product.use-case.ts
│   │   │   │   │   ├── update-product.use-case.ts
│   │   │   │   │   ├── get-product.use-case.ts
│   │   │   │   │   ├── list-products.use-case.ts
│   │   │   │   │   ├── adjust-stock.use-case.ts
│   │   │   │   │   └── transfer-stock.use-case.ts
│   │   │   │   └── output/
│   │   │   │       ├── event-bus.port.ts
│   │   │   │       └── numbering.port.ts
│   │   │   ├── dtos/
│   │   │   │   ├── create-product.dto.ts
│   │   │   │   ├── update-product.dto.ts
│   │   │   │   ├── product-response.dto.ts
│   │   │   │   ├── adjust-stock.dto.ts
│   │   │   │   └── transfer-stock.dto.ts
│   │   │   └── use-cases/
│   │   │       ├── create-product.use-case.impl.ts
│   │   │       ├── update-product.use-case.impl.ts
│   │   │       ├── get-product.use-case.impl.ts
│   │   │       ├── list-products.use-case.impl.ts
│   │   │       ├── adjust-stock.use-case.impl.ts
│   │   │       └── transfer-stock.use-case.impl.ts
│   │   ├── infrastructure/
│   │   │   ├── adapters/
│   │   │   │   ├── input/
│   │   │   │   │   └── http/
│   │   │   │   │       ├── products.controller.ts
│   │   │   │   │       ├── products.mapper.ts
│   │   │   │   │       └── products.routes.ts
│   │   │   │   └── output/
│   │   │   │       ├── persistence/
│   │   │   │       │   ├── typeorm/
│   │   │   │       │   │   ├── product.entity.ts
│   │   │   │       │   │   ├── product-category.entity.ts
│   │   │   │       │   │   ├── unit-of-measure.entity.ts
│   │   │   │       │   │   ├── product.repository.impl.ts
│   │   │   │       │   │   ├── product-category.repository.impl.ts
│   │   │   │       │   │   └── unit-of-measure.repository.impl.ts
│   │   │   │       │   └── mappers/
│   │   │   │       │       ├── product.mapper.ts
│   │   │   │       │       └── product-category.mapper.ts
│   │   │   │       └── events/
│   │   │   │           └── nestjs-event-bus.adapter.ts
│   │   │   ├── config/
│   │   │   │   └── products.module.ts
│   │   │   └── seeds/
│   │   │       └── seed-products.ts
│   │   └── products.module.ts
│   │
│   ├── inventory/
│   │   ├── domain/ ...
│   │   ├── application/ ...
│   │   └── infrastructure/ ...
│   │
│   ├── sales/
│   │   ├── domain/ ...
│   │   ├── application/ ...
│   │   └── infrastructure/ ...
│   │
│   ├── purchases/
│   │   ├── domain/ ...
│   │   ├── application/ ...
│   │   └── infrastructure/ ...
│   │
│   ├── customers/
│   │   ├── domain/ ...
│   │   ├── application/ ...
│   │   └── infrastructure/ ...
│   │
│   ├── suppliers/
│   │   ├── domain/ ...
│   │   ├── application/ ...
│   │   └── infrastructure/ ...
│   │
│   ├── cash/
│   │   ├── domain/ ...
│   │   ├── application/ ...
│   │   └── infrastructure/ ...
│   │
│   ├── shipments/
│   │   ├── domain/ ...
│   │   ├── application/ ...
│   │   └── infrastructure/ ...
│   │
│   ├── reports/
│   │   ├── domain/ ...
│   │   ├── application/ ...
│   │   └── infrastructure/ ...
│   │
│   ├── settings/
│   │   ├── domain/ ...
│   │   ├── application/ ...
│   │   └── infrastructure/ ...
│   │
│   └── shared/
│       ├── domain/
│       │   ├── value-objects/
│       │   │   ├── tenant-id.vo.ts
│       │   │   ├── money.vo.ts
│       │   │   ├── email.vo.ts
│       │   │   └── sku.vo.ts
│       │   ├── events/
│       │   │   ├── domain-event.base.ts
│       │   │   └── event-bus.port.ts
│       │   └── exceptions/
│       │       └── domain.exception.ts
│       ├── application/
│       │   ├── ports/
│       │   │   └── output/
│       │   │       ├── transaction.port.ts
│       │   │       └── numbering.port.ts
│       │   └── dtos/
│       │       └── pagination.dto.ts
│       └── infrastructure/
│           ├── adapters/
│           │   ├── output/
│           │   │   ├── persistence/
│           │   │   │   ├── typeorm/
│           │   │   │   │   ├── base.repository.impl.ts
│           │   │   │   │   └── transaction.manager.ts
│           │   │   │   └── mappers/
│           │   │   └── events/
│           │   │       └── nestjs-event-bus.adapter.ts
│           │   └── input/
│           │       └── http/
│           │           ├── guards/
│           │           │   ├── jwt-auth.guard.ts
│           │           │   ├── tenant.guard.ts
│           │           │   └── roles.guard.ts
│           │           ├── interceptors/
│           │           │   ├── tenant.interceptor.ts
│           │           │   └── transform.interceptor.ts
│           │           └── filters/
│           │               └── http-exception.filter.ts
│           └── config/
│               ├── erp.module.ts
│               └── database.config.ts (extiende el actual)
```

### 6.2 Principios de la Arquitectura

| Principio | Implementación |
|-----------|----------------|
| **Independencia de frameworks** | Domain sin imports de NestJS, TypeORM, Angular |
| **Inversión de dependencias** | Puertos (interfaces) en `domain/repositories`, `application/ports`; Adaptadores en `infrastructure/adapters` |
| **Vertical Slice** | Cada módulo (products, sales, etc.) es autónomo: domain + application + infrastructure |
| **Shared Kernel** | Solo `erp/shared` para value objects, eventos base, puertos transversales |
| **Event-Driven** | Domain events para comunicación entre slices (ej: `SalesOrderConfirmed` → `StockReserved`) |
| **CQRS ligero** | Read models optimizados para listados (vista materializada `stock_levels`); Write models para comandos |

### 6.3 Flujo de Datos Típico (Confirmar Orden de Venta)

```
HTTP POST /api/v1/erp/sales-orders/:id/confirm
    │
    ▼
SalesOrdersController.confirm(id)
    │
    ▼
ConfirmSalesOrderUseCase.execute(id)
    │
    ├──► SalesOrderRepository.findById(id) ──────► TypeORMSalesOrderRepository
    │
    ├──► ProductRepository.findByIds(productIds) ─► TypeORMProductRepository
    │
    ├──► StockReservationService.reserve(orderLines)
    │       │
    │       ├──► StockLevelRepository.lockForUpdate(productId, warehouseId)
    │       ├──► Verifica available >= qty
    │       └──► StockLevelRepository.updateReserved(qty)
    │
    ├──► SalesOrder.confirm()  (domain method - valida reglas)
    │
    ├──► SalesOrderRepository.save(order)
    │
    └──► EventBus.publish(SalesOrderConfirmedEvent)
              │
              ▼
    Inventory Module (suscriptor)
              │
              ├──► Crea InventoryMovement (type: out, reference: sales_order)
              └──► Actualiza StockLevel
```

---

## 7. Fases de Implementación

### Fase 0: Preparación y Configuración Base (Semana 1)

| Tarea | Descripción | Done |
|-------|-------------|------|
| 0.1 | Crear módulo `ErpModule` en backend que agrupe todos los submódulos ERP | ☐ |
| 0.2 | Extender `database.config.ts` para incluir nuevas entidades ERP | ☐ |
| 0.3 | Configurar migraciones TypeORM (no `synchronize` en prod) | ☐ |
| 0.4 | Crear `TenantGuard` + `TenantInterceptor` para multi-tenancy | ☐ |
| 0.5 | Añadir claim `tenant_id` en JWT y validación | ☐ |
| 0.6 | Crear `RolesGuard` con roles ERP (admin, manager, sales, warehouse, accountant) | ☐ |
| 0.7 | Frontend: añadir ruta `/erp` en `app.routes.ts` con lazy loading | ☐ |
| 0.8 | Frontend: crear `ErpLayoutComponent` (sidebar + header específico ERP) | ☐ |
| 0.9 | Frontend: configurar NgRx store raíz para ERP (`erp.state.ts`) | ☐ |
| 0.10 | Frontend: crear `ErpApiService` base con interceptores (tenant, auth) | ☐ |
| 0.11 | Docker: verificar postgres y añadir pgAdmin opcional | ☐ |
| 0.12 | Seed data: tenant demo, usuario admin, almacén por defecto, categorías base, unidades base | ☐ |

### Fase 1: Catálogos Maestros (Semana 2)

| Módulo | Backend | Frontend |
|--------|---------|----------|
| **Productos** | CRUD Product, Category, UnitOfMeasure. Entidades, repositorios, use cases, controller. Validación SKU único. | Listado con filtros, formulario reactivo (crear/editar), detalle con stock por almacén. |
| **Almacenes** | CRUD Warehouse. Default por tenant. | Gestión en Settings. |
| **Categorías** | Árbol jerárquico (parent_id). | Tree selector en formulario producto. |
| **Unidades** | CRUD UnitOfMeasure. | Selector en formulario producto. |

**Criterios de aceptación Fase 1:**
- [ ] Crear/editar/listar productos con validaciones
- [ ] Stock por almacén visible en detalle producto
- [ ] Importación CSV básica de productos
- [ ] Tests unitarios use cases (>80% coverage)

### Fase 2: Inventario y Movimientos (Semana 3)

| Módulo | Backend | Frontend |
|--------|---------|----------|
| **Stock Levels** | Vista materializada `stock_levels` (trigger o job). Repository read-only. | Tabla stock actual con filtros (almacén, categoría, stock bajo mín). |
| **Movimientos** | `InventoryMovement` entity. Repository append-only. | Kardex por producto, listado global con filtros. |
| **Ajustes** | Use case `AdjustStock` + domain event `StockAdjusted`. | Formulario ajuste (motivo, qty, almacén). |
| **Transferencias** | Use case `TransferStock` (transacción: salida + entrada). | Wizard transferencia origen→destino, múltiples líneas. |
| **Valoración** | Servicio `InventoryValuationService` (FIFO/Promedio). | Reporte valorizado en Reports. |

**Criterios de aceptación Fase 2:**
- [ ] Stock nunca negativo en productos con track_stock
- [ ] Ajuste genera movimiento y actualiza stock_levels
- [ ] Transferencia atómica entre almacenes
- [ ] Kardex muestra trazabilidad completa

### Fase 3: Clientes y Ventas (Semana 4-5)

| Módulo | Backend | Frontend |
|--------|---------|----------|
| **Clientes** | CRUD Customer. Validación crédito. | Listado, formulario, ficha con historial y estado crédito. |
| **Órdenes Venta** | Aggregate `SalesOrder` + `SalesOrderLine`. Estados máquina. Use cases: create, confirm, cancel, ship, invoice. Reserva stock al confirmar. | Listado con filtros estado/cliente/fechas. Formulario con editor de líneas (autocomplete producto, precio, descuento). Detalle con pestañas: líneas, envíos, facturas. |
| **Envíos** | Aggregate `Shipment` + `ShipmentLine`. Crear desde orden. Estados. Entrega actualiza stock y delivered_qty. | Wizard "Crear envío" desde orden. Lista envíos con tracking. |
| **Facturación Venta** | Use case `InvoiceSalesOrder` → genera `CashMovement` income. | Botón "Facturar" en orden entregada. |

**Criterios de aceptación Fase 3:**
- [ ] Flujo completo: borrador → confirmado → enviado → facturado
- [ ] Reserva/liberación stock correcta
- [ ] Entrega parcial y múltiple envíos por orden
- [ ] Control de crédito bloquea confirmación
- [ ] PDF orden de venta generable

### Fase 4: Proveedores y Compras (Semana 6)

| Módulo | Backend | Frontend |
|--------|---------|----------|
| **Proveedores** | CRUD Supplier. | Listado, formulario, ficha con historial compras. |
| **Órdenes Compra** | Aggregate `PurchaseOrder` + `PurchaseOrderLine`. Estados. Use cases: create, send, receive, cancel, invoice. Recepción actualiza stock. | Listado, formulario, wizard recepción (parcial/total). |
| **Facturación Compra** | Use case `InvoicePurchaseOrder` → genera `CashMovement` expense. | Botón "Facturar" en orden recibida. |

**Criterios de aceptación Fase 4:**
- [ ] Flujo completo: borrador → enviada → recibida → facturada
- [ ] Recepción parcial actualiza stock correctamente
- [ ] PDF orden de compra generable

### Fase 5: Caja y Tesorería (Semana 7)

| Módulo | Backend | Frontend |
|--------|---------|----------|
| **Cuentas** | CRUD CashAccount. Saldo computado. | Listado cuentas con saldo actual. Formulario. |
| **Movimientos** | CRUD CashMovement. Tipos: income/expense/transfer. Estados: pending/cleared/reconciled. | Listado con filtros potentes. Formulario manual. |
| **Conciliación** | Use case `ReconcileMovements`. Matching automático por importe/fecha/concepto. | Pantalla conciliación: pendientes vs extractos bancarios. |
| **Automáticos** | Event listeners: `SalesOrderInvoiced` → income cleared; `PurchaseOrderInvoiced` → expense cleared. | Indicador visual movimientos automáticos vs manuales. |

**Criterios de aceptación Fase 5:**
- [ ] Saldo tiempo real por cuenta
- [ ] Conciliación UX fluida (drag/drop o checkboxes)
- [ ] Movimientos automáticos desde ventas/compras
- [ ] Transferencia entre cuentas (doble asiento)

### Fase 6: Reportes y Dashboard (Semana 8)

| Módulo | Backend | Frontend |
|--------|---------|----------|
| **Dashboard KPIs** | Endpoint agregado: ventas mes, órdenes pendientes, stock bajo, caja. | Tarjetas KPI + gráficos (Chart.js o ngx-charts). |
| **Reportes Stock** | Stock valorizado, bajo mínimo, sin movimiento > N días. | Tabla exportable Excel/PDF. |
| **Reportes Ventas** | Por período, cliente, producto, vendedor. Margen bruto. | Filtros dinámicos, gráficos tendencias. |
| **Reportes Compras** | Por proveedor, producto, período. | Similar a ventas. |
| **Reportes Caja** | Flujo entradas/salidas por cuenta/período. Saldo proyectado. | Gráfico cashflow. |
| **Aging** | Cuentas por cobrar/por pagar por antigüedad. | Tablas con buckets (0-30, 31-60, 61-90, 90+). |

**Criterios de aceptación Fase 6:**
- [ ] Dashboard carga < 2s
- [ ] Exportación Excel/PDF en todos los reportes
- [ ] Filtros persistidos en localStorage

### Fase 7: Configuración, UX y Pulido (Semana 9)

| Tarea | Descripción |
|-------|-------------|
| 7.1 | Series numéricas configurables (prefijo, contador, padding) |
| 7.2 | Gestión usuarios y roles (solo admin) |
| 7.3 | Parámetros globales: moneda, decimales, IVA por defecto, backorder permitido |
| 7.4 | Auditoría: log de cambios en entidades críticas (created_by, updated_by, timestamps) |
| 7.5 | Tests E2E críticos (Cypress/Playwright): flujo venta, flujo compra, stock |
| 7.6 | Documentación Swagger/OpenAPI completa |
| 7.7 | Responsive: mobile-first en listados y formularios clave |
| 7.8 | Accesibilidad: ARIA labels, focus management, contraste |
| 7.9 | Dark mode consistente en todo ERP (reutilizar ThemeService) |
| 7.10 | Performance: lazy loading módulos, virtual scrolling tablas grandes |

### Fase 8: Demo Data & Deploy (Semana 10)

| Tarea | Descripción |
|-------|-------------|
| 8.1 | Seed completo: tenant demo, 50 productos, 20 clientes, 10 proveedores, 3 almacenes, órdenes variadas, stock, movimientos, caja |
| 8.2 | Script `npm run seed:erp` en backend |
| 8.3 | Variables entorno producción (DATABASE_URL, JWT_SECRET, CORS) |
| 8.4 | Build Docker multi-stage (frontend + backend) |
| 8.5 | Deploy a staging (Railway, Render, Fly.io, o VPS) |
| 8.6 | Smoke tests post-deploy |
| 8.7 | Añadir enlace `/erp` en header del portfolio (botón "ERP Demo") |
| 8.8 | README actualizado con instrucciones ERP |

---

## 8. Decisiones Técnicas Clave

| Tema | Decisión | Justificación |
|------|----------|---------------|
| **Multi-tenancy** | Columna `tenant_id` en todas las tablas + Row Level Security (PostgreSQL RLS) | Aislamiento total, performance, simplicidad vs schemas separados |
| **Autenticación** | JWT stateless + refresh tokens | Escalable, estándar, funciona con SSR/SPA |
| **Autorización** | RBAC basado en roles + guards por módulo | Simple, auditado, extensible a permisos granulares |
| **Validación** | class-validator DTOs en boundary (controller) + domain invariants en aggregates | Defensa en profundidad |
| **Transacciones** | TypeORM `QueryRunner` en use cases que modifican múltiples agregados | Consistencia ACID en operaciones complejas (confirmar venta, transferir) |
| **Eventos** | In-memory event bus (Node EventEmitter) + outbox pattern para fiabilidad futura | Desacoplamiento slices, base para message broker futuro |
| **Stock** | `stock_levels` vista materializada + triggers para tiempo real | Lecturas rápidas, consistencia eventual aceptable |
| **Numeración** | Servicio `NumberingService` con tabla `number_sequences` (tenant_id, type, prefix, counter, padding) | Configurable, transaccional, sin gaps |
| **Moneda/Decimales** | Value Object `Money` (amount: number, currency: string, precision: 2) + `decimal.js` para cálculos | Evita errores float, extensible multi-moneda |
| **Frontend State** | NgRx Signal Store (Angular 19) o NgRx clásico | Reactividad fine-grained, menos boilerplate |
| **UI Components** | Tailwind + Headless UI / Radix primitives (accesibles) | Consistencia, dark mode, a11y, sin dependencias pesadas |
| **Tablas** | TanStack Table (headless) + Tailwind | Features completas (sort, filter, pagination, virtualización) |
| **Formularios** | Angular Reactive Forms + Zod schema validation (compartido FE/BE) | Type-safe, validación unificada |
| **PDF** | pdfmake o jsPDF + plantillas | Generación servidor (backend) para consistencia |
| **Testing** | Jest (unit/integration backend), Vitest (frontend), Playwright (E2E) | Cobertura completa, CI/CD ready |

---

## 9. Estimación de Esfuerzo

| Fase | Backend (días) | Frontend (días) | Total (días) |
|------|----------------|-----------------|--------------|
| 0: Preparación | 3 | 2 | 5 |
| 1: Catálogos | 3 | 3 | 6 |
| 2: Inventario | 4 | 3 | 7 |
| 3: Ventas | 5 | 5 | 10 |
| 4: Compras | 3 | 3 | 6 |
| 5: Caja | 4 | 3 | 7 |
| 6: Reportes | 3 | 4 | 7 |
| 7: Config/UX | 2 | 4 | 6 |
| 8: Demo/Deploy | 2 | 1 | 3 |
| **Total** | **29** | **28** | **~57 días** |

> **Nota**: Estimación para 1 desarrollador full-stack. En paralelo FE/BE se reduce a ~10-12 semanas calendario.

---

## 10. Próximos Pasos Inmediatos

1. **Crear issues/tareas** en GitHub/GitLab por cada fase y módulo
2. **Definir contratos API** (OpenAPI spec) antes de implementar
3. **Setup CI/CD** pipeline (lint, test, build, deploy preview)
4. **Pair programming** en Fase 0 para establecer patrones base
5. **Code review** obligatorio en todos los PRs

---

## 11. Referencias y Recursos

- [Arquitectura Hexagonal (Ports & Adapters)](https://alistair.cockburn.us/hexagonal-architecture/)
- [Vertical Slice Architecture](https://www.youtube.com/watch?v=2dKZ-dWaCiU)
- [NgRx Signal Store](https://ngrx.io/guide/signalstore)
- [TanStack Table](https://tanstack.com/table)
- [TypeORM Documentation](https://typeorm.io/)
- [NestJS CQRS](https://docs.nestjs.com/recipes/cqrs)
- [PostgreSQL Row Level Security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)

---

*Documento vivo - actualizar conforme avance la implementación.*