import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from '../../../environments/environment';
import { ErpAssistantService } from './erp-assistant.service';

const BASE = `${environment.erpApiUrl}/erp/assistant`;

describe('ErpAssistantService (F5-03)', () => {
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('chat hace POST /assistant/chat con los mensajes', () => {
    const svc = TestBed.inject(ErpAssistantService);
    const messages = [{ role: 'user' as const, content: 'Hola' }];
    let result: unknown;
    svc.chat(messages).subscribe((r) => (result = r));

    const req = httpMock.expectOne(`${BASE}/chat`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ messages });
    const body = { reply: 'Hola', proposals: [] };
    req.flush(body);
    expect(result).toEqual(body);
  });

  it('confirm hace POST /assistant/confirm con el token', () => {
    const svc = TestBed.inject(ErpAssistantService);
    let result: unknown;
    svc.confirm('signed-token').subscribe((r) => (result = r));

    const req = httpMock.expectOne(`${BASE}/confirm`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ token: 'signed-token' });
    const body = { action: 'pagar_pedido', order: { id: 8, status: 'PAID' } };
    req.flush(body);
    expect(result).toEqual(body);
  });
});
