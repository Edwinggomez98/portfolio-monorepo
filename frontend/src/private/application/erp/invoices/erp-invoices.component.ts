import { Component, inject, signal, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ErpInvoicesService } from '../../../infrastructure/services/erp-invoices.service';
import {
  pageQueryParam,
  parsePageParam,
} from '../../../infrastructure/http/erp-pagination';
import { CentsPipe } from '../../../../shared/pipes/currency-cents.pipe';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { ErpPaginatorComponent } from '../ui/erp-paginator.component';
import { ErpInvoice } from '../../../domain/models/erp.model';

@Component({
  selector: 'app-erp-invoices',
  standalone: true,
  imports: [CommonModule, CentsPipe, IconComponent, ErpPaginatorComponent],
  templateUrl: './erp-invoices.component.html',
})
export class ErpInvoicesComponent implements OnInit, OnDestroy {
  private svc = inject(ErpInvoicesService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private pageSub?: Subscription;

  readonly loading = signal(true);
  readonly invoices = signal<ErpInvoice[]>([]);
  readonly error = signal<string | null>(null);
  readonly selected = signal<ErpInvoice | null>(null);
  readonly page = signal(0);
  readonly pageSize = signal(50);
  readonly total = signal(0);

  ngOnInit(): void {
    this.pageSub = this.route.queryParamMap.subscribe((params) => {
      this.page.set(parsePageParam(params.get('page')));
      this.selected.set(null);
      this.load();
    });
  }

  ngOnDestroy(): void {
    this.pageSub?.unsubscribe();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.svc
      .list({ limit: this.pageSize(), offset: this.page() * this.pageSize() })
      .subscribe({
        next: (page) => {
          this.invoices.set(page.items);
          this.total.set(page.total);
          this.loading.set(false);
        },
        error: () => {
          this.loading.set(false);
          this.error.set('Unable to load invoices.');
        },
      });
  }

  goToPage(next: number): void {
    const totalPages = Math.max(1, Math.ceil(this.total() / this.pageSize()));
    if (next < 0 || next >= totalPages || next === this.page()) return;
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { page: pageQueryParam(next) },
      queryParamsHandling: 'merge',
    });
  }

  printInvoice(inv: ErpInvoice): void {
    this.router.navigate(['/erp/invoices', inv.id, 'print']);
  }
}
