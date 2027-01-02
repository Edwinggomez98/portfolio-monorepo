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
  templateUrl: './erp-products.component.html',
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
