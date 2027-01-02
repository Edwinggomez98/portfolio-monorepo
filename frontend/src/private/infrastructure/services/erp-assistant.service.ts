import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  AssistantChatResponse,
  AssistantConfirmResult,
  AssistantMessage,
} from '../../domain/models/erp.model';

/**
 * Cliente HTTP del asistente IA del ERP (F5-01/F5-02/F5-03).
 * El chat solo devuelve propuestas firmadas; la escritura ocurre en `confirm`.
 */
@Injectable({ providedIn: 'root' })
export class ErpAssistantService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.erpApiUrl}/erp/assistant`;

  chat(messages: AssistantMessage[]): Observable<AssistantChatResponse> {
    return this.http.post<AssistantChatResponse>(`${this.apiUrl}/chat`, { messages });
  }

  confirm(token: string): Observable<AssistantConfirmResult> {
    return this.http.post<AssistantConfirmResult>(`${this.apiUrl}/confirm`, { token });
  }
}
