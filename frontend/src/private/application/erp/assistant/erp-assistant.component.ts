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
  templateUrl: './erp-assistant.component.html',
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
