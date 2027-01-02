import {
  Component,
  ElementRef,
  OnDestroy,
  computed,
  effect,
  input,
  output,
  viewChild,
} from '@angular/core';
import { IconComponent } from '../../../../shared/components/icon/icon.component';

export type ErpDialogSize = 'sm' | 'md' | 'lg' | 'xl';

/**
 * Diálogo modal del ERP sobre `<dialog>` nativo (F4-02).
 * - `open` controla la apertura vía `showModal()`.
 * - Escape, backdrop o el botón cerrar cierran el diálogo y emiten `closed`;
 *   el contenedor debe poner `open=false`.
 * - Al abrir guarda el elemento con foco (el disparador) y lo restaura al cerrar.
 * - `titleId` permite asociar un `aria-labelledby` propio si hay varios diálogos.
 */
@Component({
  selector: 'erp-dialog',
  standalone: true,
  imports: [IconComponent],
  templateUrl: './erp-dialog.component.html',
})
export class ErpDialogComponent implements OnDestroy {
  readonly open = input(false);
  readonly title = input.required<string>();
  readonly titleId = input('erp-dialog-title');
  readonly size = input<ErpDialogSize>('md');
  readonly closed = output<void>();

  readonly sizeClass = computed(() => {
    switch (this.size()) {
      case 'sm':
        return 'max-w-sm';
      case 'lg':
        return 'max-w-lg';
      case 'xl':
        return 'max-w-2xl';
      default:
        return 'max-w-md';
    }
  });

  private readonly dlg = viewChild<ElementRef<HTMLDialogElement>>('dlg');
  private previousFocus: HTMLElement | null = null;
  private closeNotified = false;

  constructor() {
    effect(() => {
      const ref = this.dlg();
      if (!ref) return;
      const dialog = ref.nativeElement;
      if (this.open()) {
        if (!dialog.open) {
          const active = document.activeElement;
          this.previousFocus = active instanceof HTMLElement ? active : null;
          this.closeNotified = false;
          dialog.showModal();
        }
      } else if (dialog.open) {
        dialog.close();
      }
    });
  }

  ngOnDestroy(): void {
    this.restoreFocus();
  }

  close(): void {
    const dialog = this.dlg()?.nativeElement;
    if (!dialog?.open) return;
    dialog.close();
    this.restoreFocus();
    this.notifyClosed();
  }

  onNativeClose(): void {
    this.restoreFocus();
    this.notifyClosed();
  }

  private notifyClosed(): void {
    if (this.open() && !this.closeNotified) {
      this.closeNotified = true;
      this.closed.emit();
    }
  }

  onCancel(event: Event): void {
    event.preventDefault();
    this.close();
  }

  onBackdropClick(event: MouseEvent, dialog: HTMLDialogElement): void {
    if (event.target === dialog) this.close();
  }

  private restoreFocus(): void {
    const target = this.previousFocus;
    this.previousFocus = null;
    if (target && target.isConnected) {
      queueMicrotask(() => target.focus());
    }
  }
}
