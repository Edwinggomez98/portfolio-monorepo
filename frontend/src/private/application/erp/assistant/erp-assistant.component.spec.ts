import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, of, throwError } from 'rxjs';
import { ErpAssistantComponent } from './erp-assistant.component';
import { ErpAuthService } from '../../../infrastructure/services/erp-auth.service';
import { ErpAssistantService } from '../../../infrastructure/services/erp-assistant.service';
import {
  AssistantChatResponse,
  AssistantConfirmResult,
  AssistantProposal,
} from '../../../domain/models/erp.model';

const future = new Date(Date.now() + 5 * 60_000).toISOString();

const createProposal: AssistantProposal = {
  token: 'token-create',
  action: 'crear_producto',
  arguments: {
    sku: 'NUEVO-1',
    name: 'Teclado',
    description: 'Mecánico',
    priceCents: 2500,
    stock: 5,
    minStock: 1,
  },
  expiresAt: future,
};

const payProposal: AssistantProposal = {
  token: 'token-pay',
  action: 'pagar_pedido',
  arguments: { orderId: 8 },
  expiresAt: future,
};

const createdProduct = {
  id: 21,
  sku: 'NUEVO-1',
  name: 'Teclado',
  description: 'Mecánico',
  priceCents: 2500,
  stock: 5,
  minStock: 1,
  archivedAt: null,
  createdAt: '2026-12-30T10:00:00.000Z',
  updatedAt: '2026-12-30T10:00:00.000Z',
};

function setup(
  role: 'admin' | 'seller',
  assistant: Partial<ErpAssistantService> = {},
) {
  const user = signal({ id: 1, email: `${role}@demo.test`, role });
  const defaultAssistant = {
    chat: jasmine.createSpy('chat').and.returnValue(of({ reply: 'Hola', proposals: [] })),
    confirm: jasmine.createSpy('confirm').and.returnValue(of({ action: 'pagar_pedido' })),
  };
  const service = { ...defaultAssistant, ...assistant };
  TestBed.configureTestingModule({
    imports: [ErpAssistantComponent],
    providers: [
      { provide: ErpAuthService, useValue: { user } },
      { provide: ErpAssistantService, useValue: service },
    ],
  });
  return TestBed.compileComponents().then(() => ({
    fixture: TestBed.createComponent(ErpAssistantComponent),
    service,
  }));
}

function buttonByText(
  fixture: ComponentFixture<ErpAssistantComponent>,
  text: string,
): HTMLButtonElement | undefined {
  const buttons = Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[];
  return buttons.find((b) => b.textContent?.trim() === text);
}

function typeAndSend(fixture: ComponentFixture<ErpAssistantComponent>, text: string): void {
  const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
  textarea.value = text;
  textarea.dispatchEvent(new Event('input'));
  fixture.detectChanges();
  const form = fixture.nativeElement.querySelector('form') as HTMLFormElement;
  form.dispatchEvent(new Event('submit'));
  fixture.detectChanges();
}

describe('ErpAssistantComponent (F5-03)', () => {
  it('muestra los cuatro ejemplos y envía el mensaje al chat', async () => {
    const response: AssistantChatResponse = {
      reply: 'No hay productos con poco stock.',
      proposals: [],
    };
    const { fixture, service } = await setup('admin', {
      chat: jasmine.createSpy('chat').and.returnValue(of(response)),
    });
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('¿Qué productos tienen poco stock?');
    expect(text).toContain('Muéstrame los últimos pedidos');
    expect(text).toContain('Crea un producto con SKU NUEVO-1');
    expect(text).toContain('Paga el pedido 8');

    typeAndSend(fixture, '¿Qué productos tienen poco stock?');

    expect(service.chat).toHaveBeenCalledWith([
      { role: 'user', content: '¿Qué productos tienen poco stock?' },
    ]);
    expect(fixture.nativeElement.textContent).toContain('No hay productos con poco stock.');
    const log = fixture.nativeElement.querySelector('[role="log"]');
    expect(log).toBeTruthy();
  });

  it('los cuatro ejemplos se envían y funcionan con respuestas y propuestas', async () => {
    let call = 0;
    const { fixture, service } = await setup('admin', {
      chat: jasmine.createSpy('chat').and.callFake(() => {
        call += 1;
        if (call === 1) return of({ reply: 'Stock bajo: Ratón.', proposals: [] });
        if (call === 2) return of({ reply: 'Últimos pedidos: #8 PENDING.', proposals: [] });
        if (call === 3) return of({ reply: 'Propuesta de producto.', proposals: [createProposal] });
        return of({ reply: 'Propuesta de pago.', proposals: [payProposal] });
      }),
    });
    fixture.detectChanges();

    const exampleButtons = Array.from(
      fixture.nativeElement.querySelectorAll('section[aria-labelledby="assistant-examples-title"] button'),
    ) as HTMLButtonElement[];
    expect(exampleButtons.length).toBe(4);

    for (const example of exampleButtons) {
      example.click();
      fixture.detectChanges();
      const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
      expect(textarea.value).toBe((example.textContent ?? '').trim());
      const form = fixture.nativeElement.querySelector('form') as HTMLFormElement;
      form.dispatchEvent(new Event('submit'));
      fixture.detectChanges();
    }

    expect(service.chat).toHaveBeenCalledTimes(4);
    const sentTexts = (service.chat as jasmine.Spy).calls.allArgs().map((args) => {
      const messages = args[0] as Array<{ role: string; content: string }>;
      return messages[messages.length - 1].content;
    });
    expect(sentTexts).toEqual([
      '¿Qué productos tienen poco stock?',
      'Muéstrame los últimos pedidos',
      'Crea un producto con SKU NUEVO-1, nombre Teclado, precio 2500 céntimos y stock 5',
      'Paga el pedido 8',
    ]);
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Stock bajo: Ratón.');
    expect(text).toContain('Últimos pedidos: #8 PENDING.');
    expect(text).toContain('Propuesta de producto.');
    expect(text).toContain('Propuesta de pago.');
    expect(fixture.nativeElement.querySelectorAll('article').length).toBe(2);
  });

  it('renderiza la respuesta como texto, sin interpretar HTML', async () => {
    const { fixture } = await setup('admin', {
      chat: jasmine
        .createSpy('chat')
        .and.returnValue(of({ reply: '<b>negrita</b> <img src=x>', proposals: [] })),
    });
    fixture.detectChanges();
    typeAndSend(fixture, 'Hola');

    const log = fixture.nativeElement.querySelector('[role="log"]') as HTMLElement;
    expect(log.textContent).toContain('<b>negrita</b> <img src=x>');
    expect(log.querySelector('b')).toBeNull();
    expect(log.querySelector('img')).toBeNull();
  });

  it('muestra la propuesta con los datos exactos y confirma solo al pulsar Confirmar', async () => {
    const { fixture, service } = await setup('admin', {
      chat: jasmine.createSpy('chat').and.returnValue(
        of({
          reply: 'Propuesta lista para confirmar.',
          proposals: [createProposal],
        }),
      ),
      confirm: jasmine
        .createSpy('confirm')
        .and.returnValue(of({ action: 'crear_producto', product: createdProduct })),
    });
    fixture.detectChanges();
    typeAndSend(fixture, 'Crea el producto');

    expect(fixture.nativeElement.textContent).toContain('Propuesta lista para confirmar.');
    expect(service.confirm).not.toHaveBeenCalled();

    const cardText = fixture.nativeElement.querySelector('article').textContent as string;
    expect(cardText).toContain('NUEVO-1');
    expect(cardText).toContain('Teclado');
    expect(cardText).toContain('Mecánico');
    expect(cardText).toContain('$25.00');
    expect(cardText).toContain('5');
    expect(cardText).toContain('1');
    expect(cardText).toContain('Pendiente');

    const confirm = buttonByText(fixture, 'Confirmar') as HTMLButtonElement;
    expect(confirm.disabled).toBeFalse();
    confirm.click();
    fixture.detectChanges();

    expect(service.confirm).toHaveBeenCalledTimes(1);
    expect(service.confirm).toHaveBeenCalledWith('token-create');
    const after = fixture.nativeElement.textContent as string;
    expect(after).toContain('Producto creado: Teclado (NUEVO-1) #21');
    expect(after).toContain('Confirmada');
    expect(buttonByText(fixture, 'Confirmar')).toBeUndefined();
  });

  it('cancelar no llama a confirm y marca la propuesta como cancelada', async () => {
    const { fixture, service } = await setup('admin', {
      chat: jasmine
        .createSpy('chat')
        .and.returnValue(of({ reply: 'Listo para pagar.', proposals: [payProposal] })),
    });
    fixture.detectChanges();
    typeAndSend(fixture, 'Paga el pedido 8');

    const cardText = fixture.nativeElement.querySelector('article').textContent as string;
    expect(cardText).toContain('#8');
    expect(cardText).toContain('Marcar como pagado y emitir factura');

    const cancel = buttonByText(fixture, 'Cancelar') as HTMLButtonElement;
    cancel.click();
    fixture.detectChanges();

    expect(service.confirm).not.toHaveBeenCalled();
    const after = fixture.nativeElement.textContent as string;
    expect(after).toContain('Cancelada');
    expect(buttonByText(fixture, 'Confirmar')).toBeUndefined();
    expect(buttonByText(fixture, 'Cancelar')).toBeUndefined();
  });

  it('seller ve la propuesta pero no puede confirmar', async () => {
    const { fixture, service } = await setup('seller', {
      chat: jasmine
        .createSpy('chat')
        .and.returnValue(of({ reply: 'Propuesta.', proposals: [createProposal] })),
    });
    fixture.detectChanges();
    typeAndSend(fixture, 'Crea el producto');

    const confirm = buttonByText(fixture, 'Confirmar') as HTMLButtonElement;
    expect(confirm.disabled).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain(
      'Solo un administrador puede confirmar propuestas.',
    );
    confirm.click();
    fixture.detectChanges();
    expect(service.confirm).not.toHaveBeenCalled();
  });

  it('confirma pagar_pedido y muestra el resultado', async () => {
    const result: AssistantConfirmResult = {
      action: 'pagar_pedido',
      order: {
        id: 8,
        customerName: 'Cliente',
        status: 'PAID',
        totalCents: 2500,
        createdBy: 1,
        createdAt: '2026-12-30T10:00:00.000Z',
      },
    };
    const { fixture, service } = await setup('admin', {
      chat: jasmine
        .createSpy('chat')
        .and.returnValue(of({ reply: 'Propuesta.', proposals: [payProposal] })),
      confirm: jasmine.createSpy('confirm').and.returnValue(of(result)),
    });
    fixture.detectChanges();
    typeAndSend(fixture, 'Paga el 8');

    (buttonByText(fixture, 'Confirmar') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(service.confirm).toHaveBeenCalledWith('token-pay');
    expect(fixture.nativeElement.textContent).toContain('Pedido #8 actualizado a PAID');
  });

  it('muestra estado de carga mientras espera al asistente', async () => {
    const pending = new Subject<AssistantChatResponse>();
    const { fixture } = await setup('admin', {
      chat: jasmine.createSpy('chat').and.returnValue(pending.asObservable()),
    });
    fixture.detectChanges();
    typeAndSend(fixture, 'Hola');

    const status = fixture.nativeElement.querySelector('[role="status"][aria-busy="true"]');
    expect(status).toBeTruthy();
    expect(status.textContent).toContain('El asistente está escribiendo');
    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.disabled).toBeTrue();

    pending.next({ reply: 'Hola', proposals: [] });
    pending.complete();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="status"][aria-busy="true"]')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Hola');
  });

  it('muestra error 503/429 del chat y vuelve a habilitar el envío', async () => {
    const { fixture } = await setup('admin', {
      chat: jasmine
        .createSpy('chat')
        .and.returnValue(
          throwError(
            () =>
              new HttpErrorResponse({
                status: 429,
                error: { message: 'Demasiados mensajes', retryAfterSeconds: 42 },
              }),
          ),
        ),
    });
    fixture.detectChanges();
    typeAndSend(fixture, 'Hola');

    const alert = fixture.nativeElement.querySelector('erp-alert');
    expect(alert).toBeTruthy();
    expect(fixture.nativeElement.textContent).toContain('Inténtalo de nuevo en 42 s');
    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.disabled).toBeFalse();
  });

  it('muestra error al fallar la confirmación sin marcar como confirmada', async () => {
    const { fixture } = await setup('admin', {
      chat: jasmine
        .createSpy('chat')
        .and.returnValue(of({ reply: 'Propuesta.', proposals: [payProposal] })),
      confirm: jasmine
        .createSpy('confirm')
        .and.returnValue(
          throwError(
            () =>
              new HttpErrorResponse({
                status: 400,
                error: { message: 'La propuesta ha caducado' },
              }),
          ),
        ),
    });
    fixture.detectChanges();
    typeAndSend(fixture, 'Paga el 8');

    (buttonByText(fixture, 'Confirmar') as HTMLButtonElement).click();
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('La propuesta ha caducado');
    expect(text).toContain('Error');
    expect(text).not.toContain('Confirmada');
  });

  it('solo envía los últimos 10 mensajes al backend', async () => {
    const { fixture, service } = await setup('admin', {
      chat: jasmine.createSpy('chat').and.returnValue(of({ reply: 'Ok', proposals: [] })),
    });
    fixture.detectChanges();
    const previous = Array.from({ length: 11 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `m${i}`,
    }));
    fixture.componentInstance.messages.set(previous);
    fixture.detectChanges();
    typeAndSend(fixture, 'último');

    const sent = (service.chat as jasmine.Spy).calls.mostRecent().args[0] as Array<{
      role: string;
      content: string;
    }>;
    expect(sent.length).toBe(10);
    expect(sent[0].content).toBe('m2');
    expect(sent[8].content).toBe('m10');
    expect(sent[9]).toEqual({ role: 'user', content: 'último' });
  });
});
