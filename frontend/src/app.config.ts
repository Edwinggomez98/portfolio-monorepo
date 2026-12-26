import { ApplicationConfig, inject, provideAppInitializer, provideZoneChangeDetection } from '@angular/core';
import { provideRouter, withInMemoryScrolling } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { apiKeyInterceptor } from './shared/interceptors/api-key.interceptor';
import { erpUnauthorizedInterceptor } from './private/infrastructure/http/erp-unauthorized.interceptor';
import { ErpAuthService } from './private/infrastructure/services/erp-auth.service';
import { provideAnimations } from '@angular/platform-browser/animations';
import { provideStore } from '@ngrx/store';
import { provideEffects } from '@ngrx/effects';
import { routes } from './app.routes';
import { quoteReducer } from './public/application/quote/store/quote.reducer';
import { QuoteEffects } from './public/application/quote/store/quote.effects';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(
      routes,
      withInMemoryScrolling({ scrollPositionRestoration: 'enabled', anchorScrolling: 'enabled' })
    ),
    provideHttpClient(withInterceptors([apiKeyInterceptor, erpUnauthorizedInterceptor])),
    // Auth check no bloqueante al arrancar: si hay token guardado y el backend
    // reinició (instanceId distinto), re-valida contra /erp/auth/me y limpia
    // la sesión si ya no es válida.
    provideAppInitializer(() => {
      const auth = inject(ErpAuthService);
      if (!auth.isAuthenticated) return;
      auth.backendInstanceChanged().subscribe({
        next: (changed) => {
          if (changed) auth.validateSession().subscribe();
        },
        error: () => undefined,
      });
    }),
    provideAnimations(),
    provideStore({ quote: quoteReducer }),
    provideEffects([QuoteEffects]),
  ],
};
