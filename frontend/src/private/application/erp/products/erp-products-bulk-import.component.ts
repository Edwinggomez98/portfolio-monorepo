import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { interval, Subscription } from 'rxjs';
import { takeWhile } from 'rxjs/operators';
import { ErpAuthService } from '../../../infrastructure/services/erp-auth.service';
import {
  BulkImportFileError,
  BulkImportJob,
  BulkImportRow,
  BulkRowLink,
  ErpProductsService,
} from '../../../infrastructure/services/erp-products.service';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { CentsPipe } from '../../../../shared/pipes/currency-cents.pipe';
import { parseCsvTable } from './product-csv-parser';
import { parseXlsxBuffer } from './xlsx-reader';
import {
  BULK_TEMPLATE_COLUMNS,
  BulkColumnKey,
  LocalValidationResult,
  PRODUCT_BULK_MAX_ROWS,
  RowValidationResult,
  rowArrayToRaw,
  mapHeader,
  validateTable,
} from './bulk-import.validation';

type PageState = 'idle' | 'parsing' | 'validated' | 'server-validating' | 'uploading' | 'tracking' | 'done';

const MAX_FILE_BYTES = 30 * 1024 * 1024; // 30 MB: 60k filas ≈ 6-12 MB

function formatNumber(value: number): string {
  return value.toLocaleString('en-US');
}

@Component({
  selector: 'app-erp-products-bulk-import',
  standalone: true,
  imports: [CommonModule, FormsModule, IconComponent, CentsPipe, RouterLink],
  templateUrl: './erp-products-bulk-import.component.html',
})
export class ErpProductsBulkImportComponent {
  auth = inject(ErpAuthService);
  private productsSvc = inject(ErpProductsService);

  readonly columns = BULK_TEMPLATE_COLUMNS;
  readonly formatNumber = formatNumber;
  readonly maxRows = PRODUCT_BULK_MAX_ROWS;
  readonly maxBytesMb = MAX_FILE_BYTES / (1024 * 1024);

  readonly state = signal<PageState>('idle');
  readonly file = signal<File | null>(null);
  readonly fileName = signal<string | null>(null);
  readonly fileSizeKb = signal(0);
  readonly dragging = signal(false);
  readonly downloading = signal(false);
  readonly error = signal<string | null>(null);
  readonly local = signal<LocalValidationResult | null>(null);
  readonly serverCheck = signal<{ validCount: number; invalidCount: number; duplicateCount: number; ok: boolean } | null>(null);
  readonly mode = signal<'all_or_nothing' | 'valid_only'>('all_or_nothing');
  readonly job = signal<BulkImportJob | null>(null);
  readonly history = signal<BulkImportJob[]>([]);

  /** Filas de la tabla de errores (máximo 200 para no congelar el DOM). */
  readonly displayedErrors = computed(() => {
    const v = this.local();
    if (!v) return [] as RowValidationResult[];
    return v.rows.filter((r) => !r.valid).slice(0, 200);
  });

  readonly previewValid = computed(() => {
    const v = this.local();
    if (!v) return [] as RowValidationResult[];
    return v.rows.filter((r) => r.valid && r.data).slice(0, 10);
  });

  readonly jobErrors = computed(() => this.job()?.errors ?? []);

  readonly busy = computed(
    () =>
      this.state() === 'parsing' ||
      this.state() === 'server-validating' ||
      this.state() === 'uploading' ||
      this.state() === 'tracking',
  );

  readonly importLabel = computed(() => {
    switch (this.state()) {
      case 'uploading':
        return 'Uploading…';
      case 'tracking':
        return 'Importing…';
      default:
        return 'Start import';
    }
  });

  readonly uploadDisabled = computed(() => {
    const v = this.local();
    if (!v || v.totalRows === 0 || v.missingColumns.length > 0) return true;
    if (this.busy()) return true;
    if (this.mode() === 'all_or_nothing' && !v.ok) return true;
    return v.validCount === 0 && this.mode() === 'valid_only';
  });

  private rawRows: string[][] = [];
  private rawRowNumbers: number[] = [];
  private headerMap: Partial<Record<BulkColumnKey, number>> = {};
  private sheetName = 'Products';
  private pollSub?: Subscription;

  constructor() {
    if (this.auth.isAdmin) this.loadHistory();
  }

  // ── Plantilla ───────────────────────────────────────────────────────────

  downloadTemplate(format: 'xlsx' | 'csv'): void {
    this.downloading.set(true);
    this.error.set(null);
    this.productsSvc.bulkTemplate(format).subscribe({
      next: (blob) => {
        this.downloading.set(false);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = format === 'csv' ? 'products-template.csv' : 'products-template.xlsx';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: (err: HttpErrorResponse) => {
        this.downloading.set(false);
        this.error.set(err.error?.message ?? 'Unable to download the template.');
      },
    });
  }

  // ── Selección de archivo ────────────────────────────────────────────────

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    if (!this.busy()) this.dragging.set(true);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(false);
    if (this.busy()) return;
    const f = event.dataTransfer?.files?.[0];
    if (f) void this.handleFile(f);
  }

  onFileInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (f) void this.handleFile(f);
  }

  private async handleFile(f: File): Promise<void> {
    this.error.set(null);
    this.serverCheck.set(null);
    this.job.set(null);
    this.local.set(null);

    if (f.size > MAX_FILE_BYTES) {
      this.error.set(`File is too large (${(f.size / (1024 * 1024)).toFixed(1)} MB). Max ${this.maxBytesMb} MB.`);
      return;
    }
    const lower = f.name.toLowerCase();
    if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv')) {
      this.error.set('Unsupported file type. Use an .xlsx (template) or .csv file.');
      return;
    }

    this.file.set(f);
    this.fileName.set(f.name);
    this.fileSizeKb.set(Math.max(1, Math.round(f.size / 1024)));
    this.state.set('parsing');

    try {
      // Ceder un frame para que el loader se pinte antes de parsear 60k filas.
      await new Promise((r) => setTimeout(r, 30));
      let header: string[];
      let rows: string[][];
      let rowNumbers: number[];
      if (lower.endsWith('.csv')) {
        const text = await f.text();
        const table = parseCsvTable(text);
        header = table.header;
        rows = table.rows;
        rowNumbers = rows.map((_, i) => i + 2);
        this.sheetName = 'CSV';
      } else {
        const buffer = await f.arrayBuffer();
        const sheet = await parseXlsxBuffer(buffer);
        header = sheet.header;
        rows = sheet.rows;
        rowNumbers = sheet.links.map((l) => l.row);
        this.sheetName = sheet.sheetName;
      }

      this.rawRows = rows;
      this.rawRowNumbers = rowNumbers;
      // Guardar el mapa de cabecera: lo usan el payload (validación servidor,
      // importación) y los links por fila.
      this.headerMap = mapHeader(header).map;
      const result = validateTable({ header, rows, rowNumbers, sheetName: this.sheetName });
      this.local.set(result);
      this.state.set('validated');
    } catch (err) {
      this.state.set('idle');
      this.error.set((err as Error)?.message ?? 'Unable to read the file. Make sure it is a valid XLSX/CSV.');
    }
  }

  // ── Validación en servidor ──────────────────────────────────────────────

  validateOnServer(): void {
    const payload = this.buildPayload();
    if (!payload || !payload.rows.length) return;
    this.error.set(null);
    this.serverCheck.set(null);
    this.state.set('server-validating');
    this.productsSvc.validateBulk(payload).subscribe({
      next: (res) => {
        this.serverCheck.set({
          validCount: res.validCount,
          invalidCount: res.invalidCount,
          duplicateCount: res.duplicateCount,
          ok: res.ok,
        });
        // Mezclar errores del servidor (p. ej. SKU existente) en la tabla local.
        const local = this.local();
        if (local) {
          const byIndex = new Map(res.rows.map((r) => [r.index, r]));
          const merged = local.rows.map((row) => {
            const srv = byIndex.get(row.index);
            if (!srv || srv.valid) return row;
            const existing = new Set(row.errors.map((e) => `${e.field}|${e.message}`));
            const extra = srv.errors.filter((e) => !existing.has(`${e.field}|${e.message}`));
            if (extra.length === 0) return row;
            return {
              ...row,
              valid: false,
              data: undefined,
              errors: [...row.errors, ...extra],
            } satisfies RowValidationResult;
          });
          const invalidCount = merged.filter((r) => !r.valid).length;
          this.local.set({
            ...local,
            rows: merged,
            invalidCount,
            validCount: merged.length - invalidCount,
            ok: merged.length > 0 && invalidCount === 0 && local.fileErrors.length === 0,
          });
        }
        this.state.set('validated');
      },
      error: (err: HttpErrorResponse) => {
        this.state.set('validated');
        this.error.set(err.error?.message ?? 'Server validation failed.');
      },
    });
  }

  // ── Importación ─────────────────────────────────────────────────────────

  startImport(): void {
    const payload = this.buildPayload();
    if (!payload || !payload.rows.length) return;
    this.error.set(null);
    this.state.set('uploading');
    this.productsSvc
      .importBulk({ ...payload, fileName: this.fileName() ?? undefined, mode: this.mode() })
      .subscribe({
        next: (res) => {
          this.state.set('tracking');
          this.trackJob(res.jobId);
        },
        error: (err: HttpErrorResponse) => {
          this.state.set('validated');
          this.error.set(err.error?.message ?? 'Unable to start the import job.');
        },
      });
  }

  private trackJob(jobId: number): void {
    this.pollSub?.unsubscribe();
    let ticks = 0;
    this.productsSvc.bulkJob(jobId).subscribe({
      next: (j) => this.job.set(j),
      error: () => undefined,
    });
    this.pollSub = interval(1000)
      .pipe(takeWhile(() => ticks < 900))
      .subscribe({
        next: () => {
          ticks += 1;
          this.productsSvc.bulkJob(jobId).subscribe({
            next: (j) => {
              this.job.set(j);
              if (j.status === 'DONE' || j.status === 'DONE_WITH_ERRORS' || j.status === 'FAILED') {
                this.state.set('done');
                this.pollSub?.unsubscribe();
                this.loadHistory();
              }
            },
            error: () => undefined,
          });
        },
      });
  }

  // ── Helpers UI ──────────────────────────────────────────────────────────

  progressPct(j: BulkImportJob): number {
    if (j.status === 'DONE' || j.status === 'DONE_WITH_ERRORS' || j.status === 'FAILED') return 100;
    if (!j.totalRows) return 0;
    return Math.min(100, Math.round((j.processedRows / j.totalRows) * 100));
  }



  formatErrors(errors: Array<{ field: string; message: string }>): string {
    return errors.map((e) => `${e.field}: ${e.message}`).join(' · ');
  }

  reset(): void {
    this.pollSub?.unsubscribe();
    this.state.set('idle');
    this.file.set(null);
    this.fileName.set(null);
    this.fileSizeKb.set(0);
    this.local.set(null);
    this.serverCheck.set(null);
    this.job.set(null);
    this.error.set(null);
    this.rawRows = [];
    this.rawRowNumbers = [];
  }

  /** Construye el payload que espera el backend a partir de las filas crudas + cabecera. */
  private buildPayload(): {
    rows: BulkImportRow[];
    links: Array<BulkRowLink | null>;
    fileErrors: BulkImportFileError[];
  } | null {
    const local = this.local();
    if (!local) return null;
    const map = this.headerMap;
    const skuCol = map.sku;
    const rows: BulkImportRow[] = this.rawRows.map((r) => rowArrayToRaw(r, map));
    const links: Array<BulkRowLink | null> = this.rawRowNumbers.map((rowNum) => ({
      sheet: this.sheetName,
      column: skuCol !== undefined ? columnLetter(skuCol) : 'A',
      row: rowNum,
    }));
    return { rows, links, fileErrors: local.fileErrors };
  }

  downloadErrorReport(): void {
    const local = this.local();
    if (!local) return;
    const lines = ['row,sku,name,errors'];
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
    for (const r of local.rows) {
      if (r.valid) continue;
      lines.push(
        [r.rowNumber, esc(r.sku ?? ''), esc(r.name ?? ''), esc(r.errors.map((e) => `${e.field}: ${e.message}`).join('; '))].join(','),
      );
    }
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'import-errors.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private loadHistory(): void {
    this.productsSvc.bulkJobs(10).subscribe({
      next: (jobs) => this.history.set(jobs),
      error: () => undefined,
    });
  }
}

function columnLetter(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}
