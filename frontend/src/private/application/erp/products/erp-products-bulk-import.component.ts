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
  template: `
    <div class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 class="text-2xl font-bold text-gray-900 dark:text-white">Bulk import products</h1>
          <p class="text-sm text-gray-500 dark:text-gray-400">
            Upload thousands of products from XLSX/CSV. Rows are validated locally before uploading, then imported in batches through a background job.
          </p>
        </div>
        <a routerLink="/erp/products" class="btn-outline">
          <app-icon name="arrow-left" [size]="14" />
          Back to products
        </a>
      </div>

      @if (!auth.isAdmin) {
        <div class="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 px-4 py-3 text-sm text-amber-800 dark:text-amber-300 flex items-center gap-2">
          <app-icon name="shield" [size]="16" />
          Bulk import is available for <strong>admin</strong> users only.
        </div>
      }

      <!-- Paso 1: plantilla -->
      <section class="card">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 class="flex items-center gap-2 font-semibold text-gray-900 dark:text-white">
              <span class="tag">1</span>
              <app-icon name="download" [size]="16" />
              Template
            </h2>
            <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">
              Download the Excel template, fill one product per row and upload it below.
              Up to {{ formatNumber(maxRows) }} rows per file, max {{ maxBytesMb }} MB.
            </p>
          </div>
          <div class="flex gap-2">
            <button type="button" (click)="downloadTemplate('xlsx')" [disabled]="downloading()" class="btn-primary">
              <app-icon name="download" [size]="14" />
              {{ downloading() ? 'Preparing…' : 'Download XLSX' }}
            </button>
            <button type="button" (click)="downloadTemplate('csv')" [disabled]="downloading()" class="btn-outline">
              CSV
            </button>
          </div>
        </div>
        <div class="mt-4 overflow-x-auto">
          <table class="w-full text-xs">
            <thead class="text-left uppercase tracking-wide text-gray-500 dark:text-gray-400">
              <tr>
                <th class="py-1.5 pr-4">Column</th>
                <th class="py-1.5 pr-4">Required</th>
                <th class="py-1.5">Rules</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-100 dark:divide-gray-800">
              @for (col of columns; track col.key) {
                <tr class="text-gray-700 dark:text-gray-300">
                  <td class="py-1.5 pr-4 font-mono">{{ col.header }}</td>
                  <td class="py-1.5 pr-4">{{ col.required ? 'Yes' : 'No' }}</td>
                  <td class="py-1.5 text-gray-500 dark:text-gray-400">{{ col.description }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </section>

      @if (auth.isAdmin && error()) {
        <div class="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-4 py-3 text-sm text-red-700 dark:text-red-400 flex items-center gap-2">
          <app-icon name="alert-triangle" [size]="16" />
          <span>{{ error() }}</span>
        </div>
      }

      <!-- Paso 2: archivo -->
      @if (auth.isAdmin) {
        <section class="card">
          <h2 class="flex items-center gap-2 font-semibold text-gray-900 dark:text-white">
            <span class="tag">2</span>
            <app-icon name="box" [size]="16" />
            Upload file
          </h2>

          <label
            class="mt-4 flex flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed cursor-pointer py-8 px-4 text-center transition-colors"
            [class.border-primary]="dragging()"
            [class.border-gray-300]="!dragging()"
            [class.bg-primary]="dragging()"
            [class.bg-primary-light]="dragging()"
            (dragover)="onDragOver($event)"
            (dragleave)="dragging.set(false)"
            (drop)="onDrop($event)"
          >
            <app-icon name="download" [size]="20" class="text-gray-400" />
            <span class="text-sm text-gray-700 dark:text-gray-200">
              Drop your <strong>.xlsx</strong> or <strong>.csv</strong> here, or <span class="text-primary dark:text-accent font-semibold">browse</span>
            </span>
            <span class="text-xs text-gray-400">Validated locally in your browser — nothing is uploaded until you confirm.</span>
            <input type="file" class="sr-only" accept=".xlsx,.csv" (change)="onFileInput($event)" [disabled]="busy()" />
          </label>

          @if (fileName()) {
            <div class="mt-3 flex items-center justify-between gap-3 text-sm">
              <span class="flex items-center gap-2 text-gray-700 dark:text-gray-200 min-w-0">
                <app-icon name="box" [size]="14" />
                <span class="truncate font-medium">{{ fileName() }}</span>
                <span class="text-xs text-gray-400 shrink-0">{{ fileSizeKb() }} KB</span>
              </span>
              <button type="button" (click)="reset()" [disabled]="busy()" class="text-xs text-gray-500 dark:text-gray-400 hover:underline">
                Remove
              </button>
            </div>
          }

          @if (state() === 'parsing') {
            <div class="mt-4 flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400" role="status">
              <app-icon name="refresh" [size]="14" class="animate-spin" />
              Reading file and validating rows locally…
            </div>
          }

          @if (local(); as v) {
            @if (v.totalRows > 0 || v.fileErrors.length > 0) {
              <!-- Resumen -->
              <div class="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div class="rounded-lg border border-gray-200 dark:border-gray-800 p-3">
                  <p class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-gray-400">Rows</p>
                  <p class="text-xl font-bold tabular text-gray-900 dark:text-white">{{ formatNumber(v.totalRows) }}</p>
                </div>
                <div class="rounded-lg border border-gray-200 dark:border-gray-800 p-3">
                  <p class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-gray-400">Valid</p>
                  <p class="text-xl font-bold tabular text-green-600 dark:text-green-400">{{ formatNumber(v.validCount) }}</p>
                </div>
                <div class="rounded-lg border border-gray-200 dark:border-gray-800 p-3">
                  <p class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-gray-400">Invalid</p>
                  <p class="text-xl font-bold tabular" [class.text-red-600]="v.invalidCount > 0" [class.dark:text-red-400]="v.invalidCount > 0">{{ formatNumber(v.invalidCount) }}</p>
                </div>
                <div class="rounded-lg border border-gray-200 dark:border-gray-800 p-3">
                  <p class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-gray-400">Duplicate SKU</p>
                  <p class="text-xl font-bold tabular text-amber-600 dark:text-amber-400">{{ formatNumber(v.duplicateCount) }}</p>
                </div>
              </div>

              @if (v.missingColumns.length > 0) {
                <div class="mt-3 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-4 py-3 text-sm text-red-700 dark:text-red-400">
                  <p class="font-semibold flex items-center gap-2"><app-icon name="alert-triangle" [size]="16" /> The file is missing required columns: {{ v.missingColumns.join(', ') }}</p>
                  <p class="text-xs mt-1">Download the template above and keep the header row intact (columns can be reordered, but not renamed).</p>
                </div>
              }

              @if (v.fileErrors.length > 0 && v.missingColumns.length === 0) {
                <div class="mt-3 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-4 py-3 text-sm text-red-700 dark:text-red-400">
                  @for (fe of v.fileErrors; track $index) {
                    <p class="flex items-center gap-2"><app-icon name="alert-triangle" [size]="14" /> {{ fe.message }}</p>
                  }
                </div>
              }

              @if (v.totalRows === 0 && v.missingColumns.length === 0) {
                <p class="mt-3 text-sm text-gray-500 dark:text-gray-400">The file has a valid header but no product rows.</p>
              }

              <!-- Tabla de errores (primeras filas inválidas) -->
              @if (displayedErrors().length > 0) {
                <div class="mt-4">
                  <div class="flex items-center justify-between gap-3 mb-1.5">
                    <h3 class="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-1.5">
                      <app-icon name="alert-triangle" [size]="14" class="text-red-500" />
                      Rows with errors
                      <span class="text-xs font-normal text-gray-400">(showing {{ displayedErrors().length }} of {{ v.invalidCount }})</span>
                    </h3>
                    <button type="button" (click)="downloadErrorReport()" class="text-xs text-primary dark:text-accent hover:underline inline-flex items-center gap-1">
                      <app-icon name="download" [size]="12" /> Download error report (CSV)
                    </button>
                  </div>
                  <div class="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-800">
                    <table class="w-full text-xs">
                      <thead class="bg-gray-50 dark:bg-darkbg-surface text-left uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        <tr>
                          <th class="px-3 py-2">Row</th>
                          <th class="px-3 py-2">SKU</th>
                          <th class="px-3 py-2">Name</th>
                          <th class="px-3 py-2">Errors</th>
                        </tr>
                      </thead>
                      <tbody class="divide-y divide-gray-100 dark:divide-gray-800">
                        @for (r of displayedErrors(); track r.index) {
                          <tr class="text-gray-700 dark:text-gray-200 align-top">
                            <td class="px-3 py-2 font-mono whitespace-nowrap">{{ r.rowNumber }}</td>
                            <td class="px-3 py-2 font-mono">{{ r.sku ?? '—' }}</td>
                            <td class="px-3 py-2 max-w-[14rem] truncate">{{ r.name ?? '—' }}</td>
                            <td class="px-3 py-2">
                              <ul class="space-y-0.5">
                                @for (e of r.errors; track e.field) {
                                  <li class="text-red-600 dark:text-red-400"><span class="font-mono">{{ e.field }}</span>: {{ e.message }}</li>
                                }
                              </ul>
                            </td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                </div>
              }

              <!-- Vista previa de filas válidas -->
              @if (previewValid().length > 0) {
                <div class="mt-4">
                  <h3 class="text-sm font-semibold text-gray-900 dark:text-white mb-1.5">Preview (first {{ previewValid().length }} valid rows)</h3>
                  <div class="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-800">
                    <table class="w-full text-xs">
                      <thead class="bg-gray-50 dark:bg-darkbg-surface text-left uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        <tr>
                          <th class="px-3 py-2">SKU</th>
                          <th class="px-3 py-2">Name</th>
                          <th class="px-3 py-2 text-right">Price</th>
                          <th class="px-3 py-2 text-right">Stock</th>
                          <th class="px-3 py-2 text-right">Min</th>
                        </tr>
                      </thead>
                      <tbody class="divide-y divide-gray-100 dark:divide-gray-800">
                        @for (p of previewValid(); track p.data!.sku) {
                          <tr class="text-gray-700 dark:text-gray-200">
                            <td class="px-3 py-2 font-mono">{{ p.data!.sku }}</td>
                            <td class="px-3 py-2">{{ p.data!.name }}</td>
                            <td class="px-3 py-2 text-right font-mono">{{ p.data!.priceCents | cents }}</td>
                            <td class="px-3 py-2 text-right font-mono">{{ p.data!.stock }}</td>
                            <td class="px-3 py-2 text-right font-mono">{{ p.data!.minStock }}</td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                </div>
              }

              <!-- Confirmación -->
              @if (v.totalRows > 0 && v.missingColumns.length === 0) {
                <div class="mt-5 border-t border-gray-100 dark:border-gray-800 pt-4 space-y-3">
                  <div class="flex flex-col sm:flex-row sm:items-center gap-3">
                    <label class="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
                      <input type="radio" name="mode" value="all_or_nothing" [ngModel]="mode()" (ngModelChange)="mode.set($event)" />
                      <span>
                        <strong>All-or-nothing</strong>
                        <span class="text-xs text-gray-500 dark:text-gray-400 block">If any row is invalid, nothing is imported.</span>
                      </span>
                    </label>
                    <label class="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
                      <input type="radio" name="mode" value="valid_only" [ngModel]="mode()" (ngModelChange)="mode.set($event)" />
                      <span>
                        <strong>Valid rows only</strong>
                        <span class="text-xs text-gray-500 dark:text-gray-400 block">Skip invalid rows and import the valid ones.</span>
                      </span>
                    </label>
                  </div>

                  <div class="flex flex-wrap items-center justify-between gap-3">
                    <p class="text-xs text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
                      <app-icon name="shield" [size]="13" />
                      Existing SKUs in the catalog are skipped (never overwritten). Imports run as an audited background job.
                    </p>
                    <div class="flex gap-2">
                      <button type="button" (click)="validateOnServer()" [disabled]="busy() || v.totalRows === 0" class="btn-outline">
                        <app-icon name="shield" [size]="14" />
                        {{ state() === 'server-validating' ? 'Checking server…' : 'Check against catalog' }}
                      </button>
                      <button
                        type="button"
                        (click)="startImport()"
                        [disabled]="uploadDisabled()"
                        class="btn-primary"
                      >
                        <app-icon name="download" [size]="14" />
                        {{ importLabel() }}
                      </button>
                    </div>
                  </div>

                  @if (serverCheck(); as sc) {
                    <div
                      class="rounded-lg border px-4 py-3 text-sm"
                      [ngClass]="sc.invalidCount > 0
                        ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400'
                        : 'border-green-200 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-900/20 dark:text-green-400'"
                    >
                      <p class="font-semibold">
                        Server check: {{ formatNumber(sc.validCount) }} importable · {{ formatNumber(sc.invalidCount) }} invalid
                        @if (sc.duplicateCount > 0) { · {{ formatNumber(sc.duplicateCount) }} duplicate }
                      </p>
                      <p class="text-xs mt-1">
                        {{ sc.ok
                          ? 'Everything is importable.'
                          : (mode() === 'all_or_nothing'
                            ? 'All-or-nothing mode will reject the whole file until errors are fixed (invalid rows or SKUs that already exist in the catalog).'
                            : 'Invalid rows (including SKUs that already exist in the catalog) will be skipped.') }}
                      </p>
                    </div>
                  }
                </div>
              }
            }
          }
        </section>
      }

      <!-- Paso 3: seguimiento del job -->
      @if (job(); as j) {
        <section class="card">
          <div class="flex items-start justify-between gap-3">
            <div>
              <h2 class="flex items-center gap-2 font-semibold text-gray-900 dark:text-white">
                <span class="tag">3</span>
                @if (j.status === 'DONE') {
                  <app-icon name="check-circle" [size]="16" class="text-green-600 dark:text-green-400" />
                } @else if (j.status === 'FAILED' || j.status === 'DONE_WITH_ERRORS') {
                  <app-icon name="alert-triangle" [size]="16" class="text-amber-600 dark:text-amber-400" />
                } @else {
                  <app-icon name="clock" [size]="16" />
                }
                Import job #{{ j.id }}
              </h2>
              <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                {{ j.fileName ?? 'pasted rows' }} · {{ j.mode === 'valid_only' ? 'Valid rows only' : 'All-or-nothing' }}
              </p>
            </div>
            <span
              class="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full shrink-0"
              [ngClass]="{
                'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400': j.status === 'PENDING' || j.status === 'RUNNING' || j.status === 'DONE_WITH_ERRORS',
                'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400': j.status === 'DONE',
                'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400': j.status === 'FAILED'
              }"
            >
              @if (j.status === 'PENDING' || j.status === 'RUNNING') {
                <app-icon name="refresh" [size]="12" class="animate-spin" />
              }
              {{ j.status }}
            </span>
          </div>

          <div class="mt-4">
            <div class="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400 mb-1">
              <span>{{ formatNumber(j.processedRows) }} / {{ formatNumber(j.totalRows) }} rows processed</span>
              <span class="tabular">{{ progressPct(j) }}%</span>
            </div>
            <div class="h-2 rounded-full bg-gray-100 dark:bg-darkbg-surface overflow-hidden">
              <div
                class="h-full bg-primary dark:bg-accent transition-all duration-300"
                [style.width.%]="progressPct(j)"
              ></div>
            </div>
          </div>

          <div class="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div class="rounded-lg border border-gray-200 dark:border-gray-800 p-3">
              <p class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-gray-400">Inserted</p>
              <p class="text-xl font-bold tabular text-green-600 dark:text-green-400">{{ formatNumber(j.insertedRows) }}</p>
            </div>
            <div class="rounded-lg border border-gray-200 dark:border-gray-800 p-3">
              <p class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-gray-400">Skipped (existing SKU)</p>
              <p class="text-xl font-bold tabular text-amber-600 dark:text-amber-400">{{ formatNumber(j.skippedRows) }}</p>
            </div>
            <div class="rounded-lg border border-gray-200 dark:border-gray-800 p-3">
              <p class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-gray-400">Invalid</p>
              <p class="text-xl font-bold tabular" [class.text-red-600]="j.invalidRows > 0" [class.dark:text-red-400]="j.invalidRows > 0">{{ formatNumber(j.invalidRows) }}</p>
            </div>
          </div>

          @if (j.error) {
            <div class="mt-3 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-4 py-3 text-sm text-red-700 dark:text-red-400 flex items-start gap-2">
              <app-icon name="alert-triangle" [size]="16" class="shrink-0 mt-0.5" />
              <span>{{ j.error }}</span>
            </div>
          }

          @if (jobErrors().length > 0) {
            <div class="mt-4">
              <h3 class="text-sm font-semibold text-gray-900 dark:text-white mb-1.5 flex items-center gap-1.5">
                <app-icon name="alert-triangle" [size]="14" class="text-red-500" />
                Rows rejected by the server
                <span class="text-xs font-normal text-gray-400">(first {{ jobErrors().length }})</span>
              </h3>
              <div class="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-800 max-h-64">
                <table class="w-full text-xs">
                  <thead class="bg-gray-50 dark:bg-darkbg-surface text-left uppercase tracking-wide text-gray-500 dark:text-gray-400 sticky top-0">
                    <tr>
                      <th class="px-3 py-2">Row</th>
                      <th class="px-3 py-2">SKU</th>
                      <th class="px-3 py-2">Errors</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-gray-100 dark:divide-gray-800">
                    @for (e of jobErrors(); track e.index) {
                      <tr class="text-gray-700 dark:text-gray-200 align-top">
                        <td class="px-3 py-2 font-mono whitespace-nowrap">{{ e.link?.row ?? (e.index + 2) }}</td>
                        <td class="px-3 py-2 font-mono">{{ e.sku ?? '—' }}</td>
                        <td class="px-3 py-2 text-red-600 dark:text-red-400">{{ formatErrors(e.errors) }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </div>
          }

          @if (j.status === 'DONE' || j.status === 'DONE_WITH_ERRORS') {
            <div class="mt-4 flex flex-wrap gap-2">
              <a routerLink="/erp/products" class="btn-primary">
                <app-icon name="box" [size]="14" />
                View products
              </a>
              <button type="button" (click)="reset()" class="btn-outline">Import another file</button>
            </div>
          }
        </section>
      }

      <!-- Historial -->
      @if (history().length > 0) {
        <section class="card p-0 overflow-x-auto">
          <div class="px-4 py-4 border-b border-gray-100 dark:border-gray-800">
            <h2 class="flex items-center gap-2 font-semibold text-gray-900 dark:text-white">
              <app-icon name="history" [size]="16" />
              Recent import jobs
            </h2>
          </div>
          <table class="w-full text-sm">
            <thead class="bg-gray-50 dark:bg-darkbg-surface text-left text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
              <tr>
                <th class="px-4 py-2">#</th>
                <th class="px-4 py-2">File</th>
                <th class="px-4 py-2">Status</th>
                <th class="px-4 py-2 text-right">Inserted</th>
                <th class="px-4 py-2 text-right">Skipped</th>
                <th class="px-4 py-2 text-right">Invalid</th>
                <th class="px-4 py-2">When</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-100 dark:divide-gray-800">
              @for (h of history(); track h.id) {
                <tr class="text-gray-700 dark:text-gray-200">
                  <td class="px-4 py-2 font-mono text-xs">{{ h.id }}</td>
                  <td class="px-4 py-2 text-xs max-w-[12rem] truncate">{{ h.fileName ?? '—' }}</td>
                  <td class="px-4 py-2 text-xs font-semibold">{{ h.status }}</td>
                  <td class="px-4 py-2 text-right tabular">{{ h.insertedRows }}</td>
                  <td class="px-4 py-2 text-right tabular">{{ h.skippedRows }}</td>
                  <td class="px-4 py-2 text-right tabular">{{ h.invalidRows }}</td>
                  <td class="px-4 py-2 text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">{{ h.createdAt | date: 'short' }}</td>
                </tr>
              }
            </tbody>
          </table>
        </section>
      }
    </div>
  `,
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
