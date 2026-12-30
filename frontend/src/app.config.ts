import { ApplicationConfig, inject } from '@angular/core';
import { provideZoneChangeDetection } from '@angular/core';
import { provideRouter, withInMemoryScrolling } from '@angular/router';
import { environment } from './environments/environment';
import {
  provideHttpClient,
  withInterceptors,
  withXsrfConfiguration,
} from '@angular/common/http';
import { apiKeyInterceptor } from './shared/interceptors/api-key.interceptor';
import { erpUnauthorizedInterceptor } from './private/infrastructure/http/erp-unauthorized.interceptor';
import { ErpAuthService } from './private/infrastructure/services/erp-auth.service';
import { provideAnimations } from '@angular/platform-browser/animations';
import { provideStore } from '@ngrx/store';
import { provideEffects } from '@ngrx/effects';
import { routes } from './app.routes';
import { quoteReducer } from './public/application/quote/store/quote.reducer';
import { QuoteEffects } from './public/application/quote/store/quote.effects';

// F1-04: borrar una vez las claves `erp_*` antiguas de localStorage
// (migración de token en JWT → cookies httpOnly).
function purgeLegacyLocalStorageKeys(): void {
  if (typeof localStorage === 'undefined') return;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith('erp_')) {
      localStorage.removeItem(key);
      i--; // re-índice tras borrar
    }
  }
}

// F1-03/F1-04: XSRF token desde la cookie __Host-erp_csrf (prod) / erp_csrf (dev).
// El navegador la envía automáticamente como cabecera X-CSRF-Token en peticiones
// mutativas same-origin. El backend valida HMAC(secret, sid).
const xsrfConfig = withXsrfConfiguration({
  cookieName: environment.production ? '__Host-erp_csrf' : 'erp_csrf',
  headerName: 'X-CSRF-Token',
});

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(
      routes,
      withInMemoryScrolling({ scrollPositionRestoration: 'enabled', anchorScrolling: 'enabled' }),
    ),
    provideHttpClient(
      withInterceptors([apiKeyInterceptor, erpUnauthorizedInterceptor]),
      xsrfConfig,
    ),
    provideAnimations(),
    provideStore({ quote: quoteReducer }),
    provideEffects([QuoteEffects]),
  ],
};

// Ejecutar la limpieza de claves legacy al cargar la aplicación (una sola vez).
purgeLegacyLocalStorageKeys();

