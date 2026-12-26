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

@Component({
  selector: 'app-erp-products',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, CentsPipe, IconComponent],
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
        <div class="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-4 py-3 text-sm text-red-700 dark:text-red-400 flex items-center justify-between gap-3">
          <span class="flex items-center gap-2"><app-icon name="alert-triangle" [size]="16" /> {{ error() }}</span>
          <button type="button" (click)="load()" class="inline-flex items-center gap-1 text-xs font-semibold underline shrink-0">
            <app-icon name="refresh" [size]="14" /> Retry
          </button>
        </div>
      }

      @if (success()) {
        <div class="rounded-lg border border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-900/20 px-4 py-3 text-sm text-green-700 dark:text-green-400 flex items-center gap-2">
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

    <!-- Modal crear/editar -->
    @if (formOpen()) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
        <div class="w-full max-w-lg rounded-2xl bg-white dark:bg-darkbg-card p-6 shadow-xl">
          <h2 class="text-lg font-bold text-gray-900 dark:text-white mb-4">
            {{ editing() ? 'Edit product' : 'New product' }}
          </h2>
          <form (ngSubmit)="save()" class="space-y-3">
            @if (!editing()) {
              <div>
                <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">SKU</label>
                <input name="sku" [(ngModel)]="form.sku" required class="input-field" placeholder="SKU-0001" />
              </div>
            }
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Name</label>
              <input name="name" [(ngModel)]="form.name" required class="input-field" />
            </div>
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Description</label>
              <input name="description" [(ngModel)]="form.description" class="input-field" />
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Price (cents)</label>
                <input type="number" name="priceCents" [(ngModel)]="form.priceCents" min="0" required class="input-field" />
                <p class="mt-1 text-xs text-gray-400">≈ {{ form.priceCents | cents }}</p>
              </div>
              @if (!editing()) {
                <div>
                  <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Initial stock</label>
                  <input type="number" name="stock" [(ngModel)]="form.stock" min="0" required class="input-field" />
                </div>
              } @else {
                <div>
                  <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Min stock</label>
                  <input type="number" name="minStock" [(ngModel)]="form.minStock" min="0" class="input-field" />
                </div>
              }
            </div>
            @if (!editing()) {
              <div>
                <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Min stock</label>
                <input type="number" name="minStock" [(ngModel)]="form.minStock" min="0" class="input-field" />
              </div>
            }
            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="formOpen.set(false)" class="btn-outline">Cancel</button>
              <button type="submit" class="btn-primary">Save</button>
            </div>
          </form>
        </div>
      </div>
    }

    <!-- Modal ajuste manual de stock -->
    @if (adjusting(); as product) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
        <div class="w-full max-w-md rounded-2xl bg-white dark:bg-darkbg-card p-6 shadow-xl">
          <div class="flex items-start justify-between gap-3 mb-4">
            <div>
              <h2 class="text-lg font-bold text-gray-900 dark:text-white">Adjust stock</h2>
              <p class="text-xs text-gray-500 dark:text-gray-400">{{ product.sku }} · {{ product.name }}</p>
            </div>
            <span class="font-mono text-sm px-2.5 py-1 rounded-lg bg-gray-100 dark:bg-darkbg-surface text-gray-700 dark:text-gray-200">
              Stock: {{ product.stock }}
            </span>
          </div>

          @if (adjustError()) {
            <p class="mb-3 text-sm text-red-600 dark:text-red-400" role="alert">{{ adjustError() }}</p>
          }

          <form (ngSubmit)="adjustStock()" class="space-y-3">
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Movement</label>
                <select name="type" [(ngModel)]="adjustForm.type" class="input-field">
                  <option value="IN">IN — add stock</option>
                  <option value="OUT">OUT — remove stock</option>
                </select>
              </div>
              <div>
                <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Quantity</label>
                <input
                  type="number"
                  name="qty"
                  [(ngModel)]="adjustForm.qty"
                  min="1"
                  required
                  class="input-field"
                />
              </div>
            </div>
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Reason</label>
              <input
                name="reason"
                [(ngModel)]="adjustForm.reason"
                maxlength="120"
                required
                placeholder="e.g. Supplier restock, damaged unit…"
                class="input-field"
              />
            </div>
            <p class="text-xs text-gray-500 dark:text-gray-400">
              Each adjustment is recorded as an immutable inventory move and audited.
            </p>
            <div class="flex justify-end gap-2 pt-2">
              <button type="button" (click)="adjusting.set(null)" class="btn-outline" [disabled]="saving()">Cancel</button>
              <button type="submit" class="btn-primary" [disabled]="saving()">
                {{ saving() ? 'Saving…' : 'Apply adjustment' }}
              </button>
            </div>
          </form>
        </div>
      </div>
    }

    <!-- Modal movimientos -->
    @if (movesOpen()) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
        <div class="w-full max-w-lg rounded-2xl bg-white dark:bg-darkbg-card p-6 shadow-xl">
          <div class="flex items-center justify-between mb-4">
            <h2 class="flex items-center gap-2 text-lg font-bold text-gray-900 dark:text-white">
              <app-icon name="history" [size]="18" />
              Inventory moves
            </h2>
            <button type="button" (click)="movesOpen.set(false)"
                    class="inline-flex h-11 w-11 -mr-2 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-darkbg-surface dark:hover:text-gray-200"
                    aria-label="Close inventory moves">
              <app-icon name="x" [size]="18" />
            </button>
          </div>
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
            <p class="text-sm text-red-600 dark:text-red-400">{{ movesError() }}</p>
          } @else if (moves().length === 0) {
            <p class="text-sm text-gray-500 dark:text-gray-400">No moves recorded.</p>
          } @else {
            <ul class="divide-y divide-gray-100 dark:divide-gray-800 max-h-80 overflow-y-auto">
              @for (m of moves(); track m.id) {
                <li class="py-2.5 flex items-start justify-between gap-3 text-sm">
                  <div class="min-w-0">
                    <p class="text-gray-700 dark:text-gray-200 truncate">{{ m.reason }}</p>
                    <p class="text-[11px] text-gray-400 dark:text-gray-500">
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
        </div>
      </div>
    }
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
  readonly movesOpen = signal(false);
  readonly movesLoading = signal(false);
  readonly movesError = signal<string | null>(null);
  readonly moves = signal<InventoryMove[]>([]);

  readonly adjusting = signal<ErpProduct | null>(null);
  readonly saving = signal(false);
  readonly adjustError = signal<string | null>(null);
  adjustForm: { type: 'IN' | 'OUT'; qty: number; reason: string } = this.emptyAdjustForm();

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
    this.editing.set(null);
    this.form = this.emptyForm();
    this.formOpen.set(true);
  }

  openEdit(p: ErpProduct): void {
    this.error.set(null);
    this.success.set(null);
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

  save(): void {
    this.error.set(null);
    this.success.set(null);
    const editing = this.editing();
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
        this.error.set(err.error?.message ?? 'Unable to save product.');
      },
    });
  }

  archive(p: ErpProduct): void {
    if (!confirm(`Archive product "${p.name}"? It will no longer be sellable.`)) return;
    this.error.set(null);
    this.success.set(null);
    this.productsSvc.archive(p.id).subscribe({
      next: () => {
        this.success.set(`Product "${p.name}" archived.`);
        this.load();
      },
      error: (err: HttpErrorResponse) => this.error.set(err.error?.message ?? 'Unable to archive product.'),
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
    this.adjustError.set(null);
    this.adjustForm = this.emptyAdjustForm();
    this.adjusting.set(p);
  }

  adjustStock(): void {
    const product = this.adjusting();
    if (!product) return;

    const qty = Number(this.adjustForm.qty);
    const reason = this.adjustForm.reason.trim();
    if (!Number.isInteger(qty) || qty < 1) {
      this.adjustError.set('Quantity must be a positive integer.');
      return;
    }
    if (!reason) {
      this.adjustError.set('Reason is required.');
      return;
    }

    this.saving.set(true);
    this.adjustError.set(null);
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
          this.adjustError.set(err.error?.message ?? 'Unable to adjust stock.');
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
