import { Component, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { ErpAuthService } from '../../../infrastructure/services/erp-auth.service';
import { ErpProductsService } from '../../../infrastructure/services/erp-products.service';
import { CentsPipe } from '../../../../shared/pipes/currency-cents.pipe';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { ErpProduct, InventoryMove } from '../../../domain/models/erp.model';
import { ErpDialogComponent } from '../ui/erp-dialog.component';
import { ErpFieldComponent } from '../ui/erp-field.component';
import { ErpAlertComponent } from '../ui/erp-alert.component';

interface ProductFormErrors {
  sku?: string;
  name?: string;
  priceCents?: string;
  stock?: string;
  minStock?: string;
}

interface AdjustFormErrors {
  qty?: string;
  reason?: string;
}

@Component({
  selector: 'app-erp-products',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    CentsPipe,
    IconComponent,
    ErpDialogComponent,
    ErpFieldComponent,
    ErpAlertComponent,
  ],
  template: `
    <div class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 class="text-2xl font-bold text-gray-900 dark:text-white">Products</h1>
          <p class="text-sm text-gray-500 dark:text-gray-400">
            Inventory catalog. Prices stored in cents; deletion is logical (archive).
          </p>
        </div>
        @if (auth.isAdmin) {
          <div class="flex flex-wrap gap-2">
            <a routerLink="/erp/products/import" class="btn-outline">
              <app-icon name="upload" [size]="16" />
              Bulk import
            </a>
            <button type="button" (click)="openCreate()" class="btn-primary">
              <app-icon name="plus" [size]="16" />
              New product
            </button>
          </div>
        }
      </div>

      @if (error()) {
        <div role="alert" aria-live="assertive" class="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-4 py-3 text-sm text-red-700 dark:text-red-400 flex items-center justify-between gap-3">
          <span class="flex items-center gap-2"><app-icon name="alert-triangle" [size]="16" /> {{ error() }}</span>
          <button type="button" (click)="load()" class="inline-flex items-center gap-1 text-xs font-semibold underline shrink-0">
            <app-icon name="refresh" [size]="14" /> Retry
          </button>
        </div>
      }

      @if (success()) {
        <div role="status" aria-live="polite" class="rounded-lg border border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-900/20 px-4 py-3 text-sm text-green-700 dark:text-green-400 flex items-center gap-2">
          <app-icon name="check-circle" [size]="16" />
          <span>{{ success() }}</span>
        </div>
      }

      <!-- Búsqueda y paginación -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="relative flex-1 sm:flex-none sm:w-full sm:max-w-sm">
          <app-icon name="search" [size]="16"
                    class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="search"
            [ngModel]="search()"
            (ngModelChange)="onSearch($event)"
            name="search"
            aria-label="Search products by SKU or name"
            class="input-field pl-9"
            placeholder="Search by SKU or name…"
          />
        </div>
        <p class="text-xs text-gray-500 dark:text-gray-400">
          Showing {{ products().length }} of {{ total() }}
        </p>
      </div>

      <!-- Tabla de productos -->
      <div class="card overflow-x-auto p-0">
        <table class="w-full text-sm">
          <thead class="bg-gray-50 dark:bg-darkbg-surface text-left text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
            <tr>
              <th class="px-4 py-3">SKU</th>
              <th class="px-4 py-3">Name</th>
              <th class="px-4 py-3 text-right">Price</th>
              <th class="px-4 py-3 text-right">Stock</th>
              <th class="px-4 py-3 text-right">Min</th>
              <th class="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-100 dark:divide-gray-800" [attr.aria-busy]="loading()">
            @if (loading()) {
              @for (r of [1, 2, 3, 4, 5, 6]; track r) {
                <tr class="border-b border-gray-100 dark:border-gray-800 last:border-0">
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-16"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-3/4"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-16 ml-auto"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-10 ml-auto"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-8 ml-auto"></div></td>
                  <td class="px-4 py-3"><div class="skeleton h-3.5 w-24 ml-auto"></div></td>
                </tr>
              }
            }
            @if (!loading()) {
              @for (p of products(); track p.id) {
                <tr class="text-gray-700 dark:text-gray-200">
                  <td class="px-4 py-3 font-mono text-xs">{{ p.sku }}</td>
                  <td class="px-4 py-3">{{ p.name }}</td>
                  <td class="px-4 py-3 text-right font-mono">{{ p.priceCents | cents }}</td>
                  <td class="px-4 py-3 text-right">
                    <span
        class="inline-flex items-center gap-1.5 font-mono"
                      [class.text-red-600]="p.stock <= p.minStock"
                      [class.dark:text-red-400]="p.stock <= p.minStock"
                      [class.font-bold]="p.stock <= p.minStock"
                    >
                      {{ p.stock }}
                      @if (p.stock <= p.minStock) {
                          <span class="font-sans inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400">
                            <app-icon name="alert-triangle" [size]="11" />
                            Low
                          </span>
                      }
                    </span>
                  </td>
                  <td class="px-4 py-3 text-right text-gray-500 dark:text-gray-400">{{ p.minStock }}</td>
                  <td class="px-4 py-3 text-right whitespace-nowrap">
                    <button type="button" (click)="openMoves(p)" class="text-xs text-primary dark:text-accent hover:underline mr-3">Moves</button>
                    @if (auth.isAdmin) {
        <button type="button" (click)="openAdjust(p)" class="text-xs text-primary dark:text-accent hover:underline mr-3">Stock</button>
                      <button type="button" (click)="openEdit(p)" class="text-xs text-primary dark:text-accent hover:underline mr-3">Edit</button>
                      <button type="button" (click)="archive(p)" class="text-xs text-red-600 dark:text-red-400 hover:underline">Archive</button>
                    }
                  </td>
                </tr>
              }
              @if (!error() && products().length === 0) {
                <tr><td colspan="6" class="px-4 py-6 text-center text-gray-500 dark:text-gray-400">No products yet.</td></tr>
              }
            }
          </tbody>
        </table>
      </div>

      <!-- Paginación -->
      @if (totalPages() > 1) {
        <div class="flex items-center justify-between gap-3 text-sm">
          <button
            type="button"
            (click)="changePage(-1)"
            [disabled]="page() === 0 || loading()"
            class="btn-outline text-xs px-3 py-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <app-icon name="chevron-left" [size]="14" />
            Prev
          </button>
          <span class="text-gray-500 dark:text-gray-400 tabular">
            Page {{ page() + 1 }} of {{ totalPages() }}
          </span>
          <button
            type="button"
            (click)="changePage(1)"
            [disabled]="page() >= totalPages() - 1 || loading()"
            class="btn-outline text-xs px-3 py-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Next
            <app-icon name="chevron-right" [size]="14" />
          </button>
        </div>
      }
    </div>

    <!-- Diálogo crear/editar -->
    <erp-dialog
      [open]="formOpen()"
      [title]="editing() ? 'Edit product' : 'New product'"
      titleId="product-form-title"
      size="lg"
      (closed)="closeForm()"
    >
      <form id="product-form" (ngSubmit)="save()" class="space-y-3" novalidate>
        @if (formError()) {
          <erp-alert tone="danger" title="No se pudo guardar">{{ formError() }}</erp-alert>
        }
        @if (!editing()) {
          <erp-field #skuField inputId="product-sku" label="SKU" [required]="true" [error]="formErrors().sku ?? ''">
            <input
              id="product-sku"
              name="sku"
              [(ngModel)]="form.sku"
              required
              class="input-field"
              placeholder="SKU-0001"
              [attr.aria-describedby]="skuField.describedBy()"
              [attr.aria-invalid]="skuField.error() ? 'true' : null"
            />
          </erp-field>
        }
        <erp-field #nameField inputId="product-name" label="Name" [required]="true" [error]="formErrors().name ?? ''">
          <input
            id="product-name"
            name="name"
            [(ngModel)]="form.name"
            required
            class="input-field"
            [attr.aria-describedby]="nameField.describedBy()"
            [attr.aria-invalid]="nameField.error() ? 'true' : null"
          />
        </erp-field>
        <erp-field inputId="product-description" label="Description">
          <input id="product-description" name="description" [(ngModel)]="form.description" class="input-field" />
        </erp-field>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <erp-field
            #priceField
            inputId="product-price"
            label="Price (cents)"
            [required]="true"
            [hint]="'≈ ' + (form.priceCents | cents)"
            [error]="formErrors().priceCents ?? ''"
          >
            <input
              id="product-price"
              type="number"
              name="priceCents"
              [(ngModel)]="form.priceCents"
              min="0"
              required
              class="input-field"
              [attr.aria-describedby]="priceField.describedBy()"
              [attr.aria-invalid]="priceField.error() ? 'true' : null"
            />
          </erp-field>
          @if (!editing()) {
            <erp-field #stockField inputId="product-stock" label="Initial stock" [required]="true" [error]="formErrors().stock ?? ''">
              <input
                id="product-stock"
                type="number"
                name="stock"
                [(ngModel)]="form.stock"
                min="0"
                required
                class="input-field"
                [attr.aria-describedby]="stockField.describedBy()"
                [attr.aria-invalid]="stockField.error() ? 'true' : null"
              />
            </erp-field>
          } @else {
            <erp-field #minFieldEdit inputId="product-min-stock" label="Min stock" [error]="formErrors().minStock ?? ''">
              <input
                id="product-min-stock"
                type="number"
                name="minStock"
                [(ngModel)]="form.minStock"
                min="0"
                class="input-field"
                [attr.aria-describedby]="minFieldEdit.describedBy()"
                [attr.aria-invalid]="minFieldEdit.error() ? 'true' : null"
              />
            </erp-field>
          }
        </div>
        @if (!editing()) {
          <erp-field #minField inputId="product-min-stock-new" label="Min stock" [error]="formErrors().minStock ?? ''">
            <input
              id="product-min-stock-new"
              type="number"
              name="minStock"
              [(ngModel)]="form.minStock"
              min="0"
              class="input-field"
              [attr.aria-describedby]="minField.describedBy()"
              [attr.aria-invalid]="minField.error() ? 'true' : null"
            />
          </erp-field>
        }
      </form>
      <div erp-dialog-footer class="flex justify-end gap-2">
        <button type="button" (click)="closeForm()" class="btn-outline">Cancel</button>
        <button type="submit" form="product-form" class="btn-primary">Save</button>
      </div>
    </erp-dialog>

    <!-- Diálogo ajuste manual de stock -->
    <erp-dialog [open]="adjusting() !== null" title="Adjust stock" titleId="adjust-stock-title" size="md" (closed)="closeAdjust()">
      @if (adjusting(); as product) {
        <p class="mb-3 flex items-center justify-between gap-3 text-xs text-erp-text-muted">
          <span>{{ product.sku }} · {{ product.name }}</span>
          <span class="font-mono text-sm px-2.5 py-1 rounded-erp-control bg-erp-surface-muted text-erp-text">
            Stock: {{ product.stock }}
          </span>
        </p>
        <form id="adjust-form" (ngSubmit)="adjustStock()" class="space-y-3" novalidate>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <erp-field inputId="adjust-type" label="Movement">
              <select id="adjust-type" name="type" [(ngModel)]="adjustForm.type" class="input-field">
                <option value="IN">IN — add stock</option>
                <option value="OUT">OUT — remove stock</option>
              </select>
            </erp-field>
            <erp-field #qtyField inputId="adjust-qty" label="Quantity" [required]="true" [error]="adjustErrors().qty ?? ''">
              <input
                id="adjust-qty"
                type="number"
                name="qty"
                [(ngModel)]="adjustForm.qty"
                min="1"
                required
                class="input-field"
                [attr.aria-describedby]="qtyField.describedBy()"
                [attr.aria-invalid]="qtyField.error() ? 'true' : null"
              />
            </erp-field>
          </div>
          <erp-field #reasonField inputId="adjust-reason" label="Reason" [required]="true" [error]="adjustErrors().reason ?? ''">
            <input
              id="adjust-reason"
              name="reason"
              [(ngModel)]="adjustForm.reason"
              maxlength="120"
              required
              placeholder="e.g. Supplier restock, damaged unit…"
              class="input-field"
              [attr.aria-describedby]="reasonField.describedBy()"
              [attr.aria-invalid]="reasonField.error() ? 'true' : null"
            />
          </erp-field>
          <p class="text-xs text-erp-text-muted">
            Each adjustment is recorded as an immutable inventory move and audited.
          </p>
        </form>
      }
      <div erp-dialog-footer class="flex justify-end gap-2">
        <button type="button" (click)="closeAdjust()" class="btn-outline" [disabled]="saving()">Cancel</button>
        <button type="submit" form="adjust-form" class="btn-primary" [disabled]="saving() || !adjusting()">
          {{ saving() ? 'Saving…' : 'Apply adjustment' }}
        </button>
      </div>
    </erp-dialog>

    <!-- Diálogo movimientos -->
    <erp-dialog [open]="movesOpen()" title="Inventory moves" titleId="moves-title" size="lg" (closed)="movesOpen.set(false)">
      @if (movesLoading()) {
        <div class="space-y-3 py-2" role="status" aria-busy="true" aria-label="Loading inventory moves">
          @for (i of [1, 2, 3, 4]; track i) {
            <div class="flex items-start justify-between gap-3">
              <div class="space-y-1.5">
                <div class="skeleton h-3.5 w-40"></div>
                <div class="skeleton h-2.5 w-28"></div>
              </div>
              <div class="skeleton h-4 w-14"></div>
            </div>
          }
        </div>
      } @else if (movesError()) {
        <erp-alert tone="danger" title="Error">{{ movesError() }}</erp-alert>
      } @else if (moves().length === 0) {
        <p class="text-sm text-erp-text-muted">No moves recorded.</p>
      } @else {
        <ul class="divide-y divide-erp-line max-h-80 overflow-y-auto">
          @for (m of moves(); track m.id) {
            <li class="py-2.5 flex items-start justify-between gap-3 text-sm">
              <div class="min-w-0">
                <p class="text-erp-text truncate">{{ m.reason }}</p>
                <p class="text-[11px] text-erp-text-muted">
                  {{ m.createdAt | date: 'short' }}
                  @if (m.refOrderId) { · Order #{{ m.refOrderId }} }
                  · User #{{ m.createdBy }}
                </p>
              </div>
              <span
                class="font-mono text-xs font-semibold px-2 py-0.5 rounded-full whitespace-nowrap"
                [ngClass]="{
                  'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400': m.type === 'IN',
                  'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400': m.type === 'OUT'
                }"
              >
                {{ m.type }} {{ m.qty }}
              </span>
            </li>
          }
        </ul>
      }
      <div erp-dialog-footer>
        <button type="button" (click)="movesOpen.set(false)" class="btn-outline">Close</button>
      </div>
    </erp-dialog>

    <!-- Confirmación de archivado (sustituye a confirm()) -->
    <erp-dialog
      [open]="archiveTarget() !== null"
      title="Archive product"
      titleId="archive-product-title"
      size="sm"
      (closed)="closeArchive()"
    >
      @if (archiveTarget(); as p) {
        @if (archiveError()) {
          <erp-alert tone="danger" title="No se pudo archivar">{{ archiveError() }}</erp-alert>
        }
        <p class="text-sm text-erp-text">
          Archive product <strong>“{{ p.name }}”</strong>? It will no longer be sellable.
        </p>
      }
      <div erp-dialog-footer class="flex justify-end gap-2">
        <button type="button" (click)="closeArchive()" class="btn-outline" [disabled]="archiving()">Cancel</button>
        <button type="button" (click)="confirmArchive()" class="btn-primary" [disabled]="archiving()">
          {{ archiving() ? 'Archiving…' : 'Archive' }}
        </button>
      </div>
    </erp-dialog>
  `,
})
export class ErpProductsComponent implements OnInit {
  auth = inject(ErpAuthService);
  private productsSvc = inject(ErpProductsService);

  readonly loading = signal(true);
  readonly products = signal<ErpProduct[]>([]);
  readonly error = signal<string | null>(null);
  readonly success = signal<string | null>(null);

  readonly formOpen = signal(false);
  readonly editing = signal<ErpProduct | null>(null);
  readonly formErrors = signal<ProductFormErrors>({});
  readonly formError = signal<string | null>(null);
  readonly movesOpen = signal(false);
  readonly movesLoading = signal(false);
  readonly movesError = signal<string | null>(null);
  readonly moves = signal<InventoryMove[]>([]);

  readonly adjusting = signal<ErpProduct | null>(null);
  readonly saving = signal(false);
  readonly adjustErrors = signal<AdjustFormErrors>({});
  adjustForm: { type: 'IN' | 'OUT'; qty: number; reason: string } = this.emptyAdjustForm();

  readonly archiveTarget = signal<ErpProduct | null>(null);
  readonly archiveError = signal<string | null>(null);
  readonly archiving = signal(false);

  form: { sku: string; name: string; description: string; priceCents: number; stock: number; minStock: number } = this.emptyForm();

  ngOnInit(): void {
    this.load();
  }

  readonly page = signal(0);
  readonly pageSize = signal(50);
  readonly total = signal(0);
  readonly search = signal('');

  totalPages = () => Math.max(1, Math.ceil(this.total() / this.pageSize()));

  onSearch(value: string): void {
    this.search.set(value);
    this.page.set(0);
    this.load();
  }

  changePage(delta: number): void {
    const next = this.page() + delta;
    if (next < 0 || next >= this.totalPages()) return;
    this.page.set(next);
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.productsSvc
      .list({
        limit: this.pageSize(),
        offset: this.page() * this.pageSize(),
        search: this.search().trim() || undefined,
      })
      .subscribe({
        next: (page) => {
          this.products.set(page.items);
          this.total.set(page.total);
          this.loading.set(false);
        },
        error: () => {
          this.loading.set(false);
          this.error.set('Unable to load products.');
        },
      });
  }

  openCreate(): void {
    this.error.set(null);
    this.success.set(null);
    this.formErrors.set({});
    this.formError.set(null);
    this.editing.set(null);
    this.form = this.emptyForm();
    this.formOpen.set(true);
  }

  openEdit(p: ErpProduct): void {
    this.error.set(null);
    this.success.set(null);
    this.formErrors.set({});
    this.formError.set(null);
    this.editing.set(p);
    this.form = {
      sku: p.sku,
      name: p.name,
      description: p.description ?? '',
      priceCents: p.priceCents,
      stock: p.stock,
      minStock: p.minStock,
    };
    this.formOpen.set(true);
  }

  closeForm(): void {
    this.formOpen.set(false);
    this.formError.set(null);
  }

  save(): void {
    this.error.set(null);
    this.success.set(null);
    this.formError.set(null);

    const errors: ProductFormErrors = {};
    const editing = this.editing();
    if (!editing && !this.form.sku.trim()) {
      errors.sku = 'SKU is required.';
    }
    if (!this.form.name.trim()) {
      errors.name = 'Name is required.';
    }
    const priceCents = Number(this.form.priceCents);
    if (!Number.isInteger(priceCents) || priceCents < 0) {
      errors.priceCents = 'Price must be a non-negative integer (cents).';
    }
    if (!editing) {
      const stock = Number(this.form.stock);
      if (!Number.isInteger(stock) || stock < 0) {
        errors.stock = 'Initial stock must be a non-negative integer.';
      }
    }
    const minStock = Number(this.form.minStock);
    if (!Number.isInteger(minStock) || minStock < 0) {
      errors.minStock = 'Min stock must be a non-negative integer.';
    }
    this.formErrors.set(errors);
    if (Object.keys(errors).length > 0) return;

    const request$ = editing
      ? this.productsSvc.update(editing.id, {
          name: this.form.name,
          description: this.form.description,
          priceCents: Number(this.form.priceCents),
          minStock: Number(this.form.minStock),
        })
      : this.productsSvc.create({
          sku: this.form.sku,
          name: this.form.name,
          description: this.form.description,
          priceCents: Number(this.form.priceCents),
          stock: Number(this.form.stock),
          minStock: Number(this.form.minStock),
        });

    request$.subscribe({
      next: () => {
        this.formOpen.set(false);
        this.success.set(editing ? 'Product updated.' : 'Product created.');
        this.load();
      },
      error: (err: HttpErrorResponse) => {
        this.formError.set(err.error?.message ?? 'Unable to save product.');
      },
    });
  }

  archive(p: ErpProduct): void {
    this.archiveError.set(null);
    this.archiveTarget.set(p);
  }

  closeArchive(): void {
    this.archiveTarget.set(null);
    this.archiveError.set(null);
  }

  confirmArchive(): void {
    const p = this.archiveTarget();
    if (!p || this.archiving()) return;
    this.error.set(null);
    this.success.set(null);
    this.archiveError.set(null);
    this.archiving.set(true);
    this.productsSvc.archive(p.id).subscribe({
      next: () => {
        this.archiving.set(false);
        this.archiveTarget.set(null);
        this.success.set(`Product "${p.name}" archived.`);
        this.load();
      },
      error: (err: HttpErrorResponse) => {
        this.archiving.set(false);
        this.archiveError.set(err.error?.message ?? 'Unable to archive product.');
      },
    });
  }

  openMoves(p: ErpProduct): void {
    this.moves.set([]);
    this.movesError.set(null);
    this.movesLoading.set(true);
    this.movesOpen.set(true);
    this.productsSvc.moves(p.id).subscribe({
      next: (list) => {
        this.moves.set(list);
        this.movesLoading.set(false);
      },
      error: () => {
        this.movesLoading.set(false);
        this.movesError.set('Unable to load inventory moves.');
      },
    });
  }

  openAdjust(p: ErpProduct): void {
    this.error.set(null);
    this.success.set(null);
    this.adjustErrors.set({});
    this.adjustForm = this.emptyAdjustForm();
    this.adjusting.set(p);
  }

  closeAdjust(): void {
    this.adjusting.set(null);
    this.adjustErrors.set({});
  }

  adjustStock(): void {
    const product = this.adjusting();
    if (!product) return;

    const qty = Number(this.adjustForm.qty);
    const reason = this.adjustForm.reason.trim();
    const errors: AdjustFormErrors = {};
    if (!Number.isInteger(qty) || qty < 1) {
      errors.qty = 'Quantity must be a positive integer.';
    }
    if (!reason) {
      errors.reason = 'Reason is required.';
    }
    this.adjustErrors.set(errors);
    if (Object.keys(errors).length > 0) return;

    this.saving.set(true);
    this.productsSvc
      .adjustStock(product.id, { type: this.adjustForm.type, qty, reason })
      .subscribe({
        next: (updated) => {
          this.saving.set(false);
          this.adjusting.set(null);
          this.success.set(
            `${this.adjustForm.type === 'IN' ? 'Added' : 'Removed'} ${qty} unit(s) for "${product.name}". New stock: ${updated.stock}.`,
          );
          this.load();
        },
        error: (err: HttpErrorResponse) => {
          this.saving.set(false);
          this.adjustErrors.set({ reason: err.error?.message ?? 'Unable to adjust stock.' });
        },
      });
  }

  private emptyForm() {
    return { sku: '', name: '', description: '', priceCents: 0, stock: 0, minStock: 0 };
  }

  private emptyAdjustForm(): { type: 'IN' | 'OUT'; qty: number; reason: string } {
    return { type: 'IN', qty: 1, reason: '' };
  }
}
