import { ConfigService } from '@nestjs/config';

/**
 * Configuración del módulo ERP.
 * Regla de oro (ver ERP.md §7): las credenciales de demo NUNCA se hardcodean,
 * se leen de variables de entorno y solo se exponen si DEMO_MODE=true.
 */
export interface ErpConfig {
  /** Si true, el login muestra las credenciales de demo y el backend las acepta. */
  demoMode: boolean;
  /** Contraseña del usuario admin sembrado en demo (solo con DEMO_MODE=true). */
  demoUser: string;
  demoPassword: string;
  /** Nombre del usuario admin sembrado siempre (su password se genera en seed). */
  adminEmail: string;
  /** Tasa de impuesto por defecto aplicada a las facturas (porcentaje). */
  taxRate: number;
  /** Moneda por defecto del ERP. */
  currency: string;
  /** Permite ejecutar el job de reset de demo (guardrail). */
  allowReset: boolean;
}

export function buildErpConfig(config: ConfigService): ErpConfig {
  const demoMode = config.get<string>('DEMO_MODE') === 'true';

  return {
    demoMode,
    demoUser: config.get<string>('DEMO_USER') || 'admin',
    demoPassword: config.get<string>('DEMO_PASSWORD') || '',
    adminEmail: config.get<string>('ERP_ADMIN_EMAIL') || 'admin@erp.demo',
    taxRate: Number(config.get<string>('ERP_TAX_RATE') ?? 16),
    currency: config.get<string>('ERP_CURRENCY') || 'USD',
    allowReset: config.get<string>('ALLOW_RESET') === 'true',
  };
}
