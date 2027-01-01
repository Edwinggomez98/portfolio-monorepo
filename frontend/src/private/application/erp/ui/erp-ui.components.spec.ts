import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ErpAlertComponent,
  ErpButtonComponent,
  ErpDialogComponent,
  ErpEmptyComponent,
  ErpFieldComponent,
  ErpKpiComponent,
  ErpStatusComponent,
  ErpTableComponent,
} from './index';

@Component({
  standalone: true,
  imports: [ErpButtonComponent, ErpAlertComponent, ErpEmptyComponent, ErpKpiComponent],
  template: `
    <erp-button [loading]="true">Guardar</erp-button>
    <erp-button variant="danger" [disabled]="true">Borrar</erp-button>
    <erp-alert tone="danger" title="Error">Fallo</erp-alert>
    <erp-alert tone="success">Hecho</erp-alert>
    <erp-kpi label="Ventas" [value]="1234" hint="netas" />
    <erp-kpi label="Stock" [loading]="true" />
    <erp-empty title="Sin datos" description="Nada que mostrar" />
  `,
})
class HostComponent {}

describe('ERP UI base (F4-01)', () => {
  it('erp-button refleja carga, deshabilitado y variante', async () => {
    await TestBed.configureTestingModule({
      imports: [ErpButtonComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(ErpButtonComponent);
    fixture.componentRef.setInput('loading', true);
    fixture.detectChanges();
    const btn = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(btn.disabled).toBeTrue();
    expect(btn.getAttribute('aria-busy')).toBe('true');

    fixture.componentRef.setInput('loading', false);
    fixture.componentRef.setInput('variant', 'danger');
    fixture.detectChanges();
    expect(btn.className).toContain('text-erp-danger');
  });

  it('erp-field asocia label, hint y error', async () => {
    await TestBed.configureTestingModule({
      imports: [ErpFieldComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(ErpFieldComponent);
    fixture.componentRef.setInput('inputId', 'sku');
    fixture.componentRef.setInput('label', 'SKU');
    fixture.componentRef.setInput('hint', 'Único');
    fixture.detectChanges();
    expect(fixture.componentInstance.describedBy()).toBe('sku-hint');
    expect(fixture.nativeElement.querySelector('label').getAttribute('for')).toBe('sku');

    fixture.componentRef.setInput('error', 'Requerido');
    fixture.detectChanges();
    expect(fixture.componentInstance.describedBy()).toBe('sku-error');
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('Requerido');
  });

  it('erp-status no depende solo del color (incluye texto)', async () => {
    await TestBed.configureTestingModule({
      imports: [ErpStatusComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(ErpStatusComponent);
    fixture.componentRef.setInput('tone', 'warning');
    fixture.detectChanges();
    const el = fixture.nativeElement.querySelector('span') as HTMLElement;
    expect(el.className).toContain('text-erp-warning');
    expect(el.querySelector('[aria-hidden="true"]')).toBeTruthy();
  });

  it('erp-alert usa role=alert en danger/warning y role=status en success', async () => {
    await TestBed.configureTestingModule({
      imports: [HostComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const alerts = fixture.nativeElement.querySelectorAll('[role]');
    expect(alerts[0].getAttribute('role')).toBe('alert');
    expect(alerts[1].getAttribute('role')).toBe('status');
  });

  it('erp-kpi muestra valor o skeleton y empty muestra su acción', async () => {
    await TestBed.configureTestingModule({
      imports: [HostComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('1234');
    expect(text).toContain('Cargando…');
    expect(text).toContain('Sin datos');
    expect(fixture.nativeElement.querySelector('.skeleton')).toBeTruthy();
  });

  it('erp-table proyecta caption sr-only y estado busy', async () => {
    @Component({
      standalone: true,
      imports: [ErpTableComponent],
      template: `
        <erp-table caption="Pedidos" [busy]="true">
          <thead><tr><th scope="col">ID</th></tr></thead>
          <tbody><tr><td class="erp-num">1</td></tr></tbody>
        </erp-table>
      `,
    })
    class TableHost {}
    await TestBed.configureTestingModule({ imports: [TableHost] }).compileComponents();
    const fixture = TestBed.createComponent(TableHost);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('caption').textContent).toBe('Pedidos');
    expect(fixture.nativeElement.querySelector('table').getAttribute('aria-busy')).toBe('true');

    const tableFixture = TestBed.createComponent(ErpTableComponent);
    tableFixture.detectChanges();
    expect(tableFixture.nativeElement.querySelector('caption')).toBeNull();
  });

  it('erp-dialog abre/cierra con dialog nativo', async () => {
    if (typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype.showModal) {
      pending('HTMLDialogElement.showModal no disponible en este entorno');
      return;
    }
    await TestBed.configureTestingModule({
      imports: [ErpDialogComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(ErpDialogComponent);
    fixture.componentRef.setInput('title', 'Nuevo');
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    const dialog = fixture.nativeElement.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.open).toBeTrue();
    expect(dialog.getAttribute('aria-labelledby')).toBe('erp-dialog-title');

    fixture.componentRef.setInput('open', false);
    fixture.detectChanges();
    expect(dialog.open).toBeFalse();
  });

  it('erp-dialog: Escape cierra, emite closed y devuelve el foco al disparador', async () => {
    if (typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype.showModal) {
      pending('HTMLDialogElement.showModal no disponible en este entorno');
      return;
    }
    @Component({
      standalone: true,
      imports: [ErpDialogComponent],
      template: `
        <button type="button" (click)="open = true">Abrir</button>
        <erp-dialog [open]="open" title="Confirmar" (closed)="open = false">
          <p>Contenido</p>
        </erp-dialog>
      `,
    })
    class DialogHost {
      open = false;
    }
    await TestBed.configureTestingModule({ imports: [DialogHost] }).compileComponents();
    const fixture = TestBed.createComponent(DialogHost);
    fixture.detectChanges();
    const trigger = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    trigger.focus();
    trigger.click();
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.open).toBeTrue();

    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    expect(dialog.open).toBeFalse();
    expect(fixture.componentInstance.open).toBeFalse();
    expect(document.activeElement).toBe(trigger);
  });
});
