import { Component, ElementRef, ViewChild, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ErpAuthService } from '../../../infrastructure/services/erp-auth.service';
import { ErpAssistantService } from '../../../infrastructure/services/erp-assistant.service';
import {
  AssistantConfirmResult,
  AssistantMessage,
  AssistantProposal,
} from '../../../domain/models/erp.model';
import { CentsPipe } from '../../../../shared/pipes/currency-cents.pipe';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { ErpAlertComponent } from '../ui/erp-alert.component';
import { ErpButtonComponent } from '../ui/erp-button.component';
import { ErpEmptyComponent } from '../ui/erp-empty.component';
import { ErpStatusComponent } from '../ui/erp-status.component';

/** El backend acepta como máximo 10 mensajes por petición (F5-01). */
export const ASSISTANT_HISTORY_LIMIT = 10;

export interface AssistantChatEntry {
  role: 'user' | 'assistant';
  content: string;
}

type ProposalStatus = 'pending' | 'confirming' | 'confirmed' | 'cancelled' | 'error';

export interface ProposalCard {
  id: number;
  proposal: AssistantProposal;
  status: ProposalStatus;
  message?: string;
  result?: string;
}

const EXAMPLES: string[] = [
  '¿Qué productos tienen poco stock?',
  'Muéstrame los últimos pedidos',
  'Crea un producto con SKU NUEVO-1, nombre Teclado, precio 2500 céntimos y stock 5',
  'Paga el pedido 8',
];

function normalizeHttpError(error: unknown): string {
  if (!(error instanceof HttpErrorResponse)) {
    return 'No se pudo completar la petición. Inténtalo de nuevo.';
  }
  const body = error.error as
    | { message?: string | string[]; retryAfterSeconds?: number }
    | string
    | null;
  const apiMessage =
    typeof body === 'string'
      ? body
      : Array.isArray(body?.message)
        ? body.message.join(', ')
        : body?.message;

  if (error.status === 0) {
    return 'No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.';
  }
  if (error.status === 503) {
    return (
      apiMessage ||
      'El asistente no está disponible ahora mismo (proveedor deshabilitado o sin clave).'
    );
  }
  if (error.status === 429) {
    const seconds =
      typeof body === 'object' && body && typeof body.retryAfterSeconds === 'number'
        ? body.retryAfterSeconds
        : null;
    return seconds
      ? `Demasiados mensajes. Inténtalo de nuevo en ${seconds} s.`
      : apiMessage || 'Demasiados mensajes. Espera un momento antes de volver a preguntar.';
  }
  if (error.status === 403) {
    return apiMessage || 'No tienes permiso para realizar esta acción.';
  }
  if (error.status === 400) {
    return apiMessage || 'La petición no es válida.';
  }
  return apiMessage || 'No se pudo completar la petición. Inténtalo de nuevo.';
}

/**
 * Chat del asistente IA (F5-03, PLAN_REFORMA_ERP).
 * - Historial solo en memoria; solo se envían los últimos 10 mensajes.
 * - Respuestas renderizadas como texto (sin `innerHTML`).
 * - Las propuestas del backend se muestran tal cual y solo se ejecutan al
 *   pulsar Confirmar (admin). Cancelar no llama a `confirm`.
 */
@Component({
  selector: 'app-erp-assistant',
  standalone: true,
  imports: [
    CommonModule,
    CentsPipe,
    IconComponent,
    ErpAlertComponent,
    ErpButtonComponent,
    ErpEmptyComponent,
    ErpStatusComponent,
  ],
  template: `
    <div class="space-y-5">
      <div>
        <h1 class="text-2xl font-bold text-erp-text">Asistente</h1>
        <p class="text-sm text-erp-text-muted">
          Consulta productos y pedidos o prepara cambios. Los cambios solo se aplican al
          confirmar la propuesta.
        </p>
      </div>

      <section
        class="rounded-erp-surface border border-erp-line bg-erp-surface p-4"
        aria-labelledby="assistant-examples-title"
      >
        <h2
          id="assistant-examples-title"
          class="text-xs font-semibold uppercase tracking-wide text-erp-text-muted"
        >
          Ejemplos
        </h2>
        <div class="mt-2 flex flex-wrap gap-2">
          @for (example of examples; track example) {
            <button
              type="button"
              (click)="useExample(example)"
              [disabled]="loading()"
              class="inline-flex min-h-8 items-center rounded-erp-control border border-erp-control-border bg-erp-surface px-2.5 py-1.5 text-left text-xs text-erp-text hover:bg-erp-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
            >
              {{ example }}
            </button>
          }
        </div>
      </section>

      <section
        class="rounded-erp-surface border border-erp-line bg-erp-surface p-4"
        aria-label="Conversación"
      >
        <div class="space-y-3" role="log" aria-live="polite" aria-relevant="additions text">
          @if (messages().length === 0 && !loading()) {
            <erp-empty
              title="Aún no hay mensajes"
              description="Escribe una pregunta o elige uno de los ejemplos para empezar."
            />
          }
          @for (message of messages(); track $index) {
            <div
              class="flex"
              [class.justify-end]="message.role === 'user'"
              [class.justify-start]="message.role === 'assistant'"
            >
              <div
                class="max-w-[85%] rounded-erp-surface border px-3 py-2 text-sm"
                [class]="
                  message.role === 'user'
                    ? 'border-erp-action/30 bg-erp-action/10 text-erp-text'
                    : 'border-erp-line bg-erp-surface-muted text-erp-text'
                "
              >
                <p class="text-[11px] font-semibold uppercase tracking-wide text-erp-text-muted">
                  {{ message.role === 'user' ? 'Tú' : 'Asistente' }}
                </p>
                <p class="mt-0.5 whitespace-pre-wrap break-words">{{ message.content }}</p>
              </div>
            </div>
          }

          @if (loading()) {
            <div class="flex justify-start" role="status" aria-busy="true">
              <div
                class="inline-flex items-center gap-2 rounded-erp-surface border border-erp-line bg-erp-surface-muted px-3 py-2 text-sm text-erp-text-muted"
              >
                <span
                  class="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
                  aria-hidden="true"
                ></span>
                El asistente está escribiendo…
              </div>
            </div>
          }
        </div>

        @if (error()) {
          <div class="mt-4">
            <erp-alert tone="danger" title="No se pudo completar la petición">
              {{ error() }}
            </erp-alert>
          </div>
        }

        <form class="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end" (submit)="send($event)">
          <div class="flex-1">
            <label for="assistant-input" class="sr-only">Mensaje para el asistente</label>
            <textarea
              #inputBox
              id="assistant-input"
              rows="2"
              [value]="draft()"
              (input)="draft.set($any($event.target).value)"
              [disabled]="loading()"
              maxlength="4000"
              placeholder="Escribe tu pregunta o petición…"
              class="input-field w-full resize-y"
            ></textarea>
          </div>
          <erp-button type="submit" [loading]="loading()" [disabled]="!canSend()">
            <app-icon name="message" [size]="14" />
            Enviar
          </erp-button>
        </form>
        <p class="mt-1 text-xs text-erp-text-muted">
          Se envían como máximo los últimos {{ historyLimit }} mensajes. Historial solo en
          memoria.
        </p>
      </section>

      @if (proposals().length > 0) {
        <section class="space-y-3" aria-labelledby="assistant-proposals-title">
          <h2 id="assistant-proposals-title" class="text-lg font-semibold text-erp-text">
            Propuestas del asistente
          </h2>

          @for (card of proposals(); track card.id) {
            <article
              class="rounded-erp-surface border border-erp-line bg-erp-surface p-4 space-y-3"
              [attr.aria-label]="
                card.proposal.action === 'crear_producto'
                  ? 'Propuesta: crear producto'
                  : 'Propuesta: pagar pedido'
              "
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h3 class="text-sm font-semibold text-erp-text">
                  {{
                    card.proposal.action === 'crear_producto'
                      ? 'Crear producto'
                      : 'Pagar pedido'
                  }}
                </h3>
                @switch (card.status) {
                  @case ('confirmed') {
                    <erp-status tone="success">Confirmada</erp-status>
                  }
                  @case ('cancelled') {
                    <erp-status tone="neutral">Cancelada</erp-status>
                  }
                  @case ('error') {
                    <erp-status tone="danger">Error</erp-status>
                  }
                  @case ('confirming') {
                    <erp-status tone="info">Confirmando…</erp-status>
                  }
                  @default {
                    <erp-status tone="warning">Pendiente</erp-status>
                  }
                }
              </div>

              @if (card.proposal.action === 'crear_producto') {
                <dl class="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                  <div>
                    <dt class="text-xs uppercase tracking-wide text-erp-text-muted">SKU</dt>
                    <dd class="font-mono font-semibold text-erp-text">
                      {{ argText(card.proposal, 'sku') }}
                    </dd>
                  </div>
                  <div>
                    <dt class="text-xs uppercase tracking-wide text-erp-text-muted">Nombre</dt>
                    <dd class="font-semibold text-erp-text">
                      {{ argText(card.proposal, 'name') }}
                    </dd>
                  </div>
                  <div>
                    <dt class="text-xs uppercase tracking-wide text-erp-text-muted">Precio</dt>
                    <dd class="text-erp-text">{{ argNumber(card.proposal, 'priceCents') | cents }}</dd>
                  </div>
                  <div>
                    <dt class="text-xs uppercase tracking-wide text-erp-text-muted">Stock</dt>
                    <dd class="text-erp-text">{{ argNumber(card.proposal, 'stock') }}</dd>
                  </div>
                  <div>
                    <dt class="text-xs uppercase tracking-wide text-erp-text-muted">
                      Stock mínimo
                    </dt>
                    <dd class="text-erp-text">{{ argNumber(card.proposal, 'minStock') }}</dd>
                  </div>
                  <div class="sm:col-span-2">
                    <dt class="text-xs uppercase tracking-wide text-erp-text-muted">
                      Descripción
                    </dt>
                    <dd class="whitespace-pre-wrap text-erp-text">
                      {{ argText(card.proposal, 'description') || '—' }}
                    </dd>
                  </div>
                </dl>
              } @else {
                <dl class="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                  <div>
                    <dt class="text-xs uppercase tracking-wide text-erp-text-muted">Pedido</dt>
                    <dd class="font-semibold text-erp-text">
                      #{{ argNumber(card.proposal, 'orderId') }}
                    </dd>
                  </div>
                  <div>
                    <dt class="text-xs uppercase tracking-wide text-erp-text-muted">Acción</dt>
                    <dd class="text-erp-text">Marcar como pagado y emitir factura</dd>
                  </div>
                </dl>
              }

              <p class="text-xs text-erp-text-muted">
                Caduca: {{ card.proposal.expiresAt }}
                @if (isExpired(card.proposal) && card.status === 'pending') {
                  <span class="font-semibold text-erp-danger"> · Caducada</span>
                }
              </p>

              @if (card.message) {
                <erp-alert
                  [tone]="card.status === 'error' ? 'danger' : 'info'"
                  [title]="card.status === 'error' ? 'No se pudo confirmar' : 'Resultado'"
                >
                  {{ card.message }}
                </erp-alert>
              }

              @if (card.result) {
                <p class="text-sm font-semibold text-erp-success" role="status">
                  {{ card.result }}
                </p>
              }

              @if (card.status === 'pending' || card.status === 'error') {
                @if (!isAdmin()) {
                  <p class="text-xs text-erp-text-muted">
                    Solo un administrador puede confirmar propuestas.
                  </p>
                }
                <div class="flex flex-wrap items-center gap-2">
                  <erp-button
                    variant="primary"
                    size="sm"
                    [disabled]="!isAdmin() || isExpired(card.proposal)"
                    (click)="confirm(card)"
                  >
                    Confirmar
                  </erp-button>
                  <erp-button variant="secondary" size="sm" (click)="cancel(card.id)">
                    Cancelar
                  </erp-button>
                </div>
              }
            </article>
          }
        </section>
      }
    </div>
  `,
})
export class ErpAssistantComponent {
  private readonly assistant = inject(ErpAssistantService);
  private readonly auth = inject(ErpAuthService);

  readonly examples = EXAMPLES;
  readonly historyLimit = ASSISTANT_HISTORY_LIMIT;

  readonly messages = signal<AssistantChatEntry[]>([]);
  readonly proposals = signal<ProposalCard[]>([]);
  readonly draft = signal('');
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  readonly isAdmin = computed(() => this.auth.user()?.role === 'admin');
  readonly canSend = computed(() => !this.loading() && this.draft().trim().length > 0);

  private nextCardId = 1;

  @ViewChild('inputBox') private inputBox?: ElementRef<HTMLTextAreaElement>;

  useExample(text: string): void {
    this.draft.set(text);
    this.inputBox?.nativeElement.focus();
  }

  send(event?: Event): void {
    event?.preventDefault();
    const text = this.draft().trim();
    if (!text || this.loading()) return;

    const nextHistory: AssistantMessage[] = [
      ...this.messages().map((m) => ({ role: m.role, content: m.content })),
      { role: 'user' as const, content: text },
    ].slice(-ASSISTANT_HISTORY_LIMIT);

    this.messages.set(nextHistory);
    this.draft.set('');
    this.error.set(null);
    this.loading.set(true);

    this.assistant.chat(nextHistory).subscribe({
      next: (response) => {
        this.messages.update((list) =>
          [...list, { role: 'assistant' as const, content: response.reply ?? '' }].slice(
            -ASSISTANT_HISTORY_LIMIT,
          ),
        );
        if (response.proposals?.length) {
          const cards: ProposalCard[] = response.proposals.map((proposal) => ({
            id: this.nextCardId++,
            proposal,
            status: 'pending' as const,
          }));
          this.proposals.update((list) => [...list, ...cards]);
        }
        this.loading.set(false);
      },
      error: (err: unknown) => {
        this.error.set(normalizeHttpError(err));
        this.loading.set(false);
      },
    });
  }

  confirm(card: ProposalCard): void {
    if (!this.isAdmin() || card.status === 'confirming') return;
    if (this.isExpired(card.proposal)) {
      this.patchCard(card.id, {
        status: 'error',
        message: 'La propuesta ha caducado. Pide una nueva al asistente.',
      });
      return;
    }
    this.patchCard(card.id, { status: 'confirming', message: undefined });
    this.assistant.confirm(card.proposal.token).subscribe({
      next: (result) => {
        this.patchCard(card.id, {
          status: 'confirmed',
          message: undefined,
          result: this.describeResult(result),
        });
      },
      error: (err: unknown) => {
        this.patchCard(card.id, { status: 'error', message: normalizeHttpError(err) });
      },
    });
  }

  cancel(cardId: number): void {
    this.patchCard(cardId, { status: 'cancelled', message: undefined });
  }

  argText(proposal: AssistantProposal, key: string): string {
    const value = proposal.arguments[key];
    return typeof value === 'string' ? value : value == null ? '' : String(value);
  }

  argNumber(proposal: AssistantProposal, key: string): number {
    const value = proposal.arguments[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
      return Number(value);
    }
    return 0;
  }

  isExpired(proposal: AssistantProposal): boolean {
    const expires = Date.parse(proposal.expiresAt);
    return Number.isFinite(expires) && expires <= Date.now();
  }

  private describeResult(result: AssistantConfirmResult): string {
    if (result.action === 'crear_producto' && result.product) {
      return `Producto creado: ${result.product.name} (${result.product.sku}) #${result.product.id}`;
    }
    if (result.action === 'pagar_pedido' && result.order) {
      return `Pedido #${result.order.id} actualizado a ${result.order.status}`;
    }
    return 'Acción confirmada.';
  }

  private patchCard(cardId: number, patch: Partial<ProposalCard>): void {
    this.proposals.update((list) =>
      list.map((card) => (card.id === cardId ? { ...card, ...patch } : card)),
    );
  }
}
