import { Pipe, PipeTransform } from '@angular/core';

/** Formatea centavos (entero) como moneda. El dinero nunca es float (ERP.md §4). */
@Pipe({
  name: 'cents',
  standalone: true,
})
export class CentsPipe implements PipeTransform {
  transform(value: number | null | undefined, currency = 'USD'): string {
    if (value === null || value === undefined) return '—';
    const amount = value / 100;
    try {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency,
        minimumFractionDigits: 2,
      }).format(amount);
    } catch {
      return `${amount.toFixed(2)} ${currency}`;
    }
  }
}
