import { Component, Input } from '@angular/core';
import { NgClass } from '@angular/common';

/**
 * Icono SVG inline único para toda la app (landing + ERP).
 * - 24x24, stroke=currentColor, sin dependencias externas.
 * - Decorativo por defecto (`aria-hidden="true"`); si `label` está presente
 *   se expone como `role="img"` + `aria-label` para iconos con significado propio.
 */
export type IconName =
  // navegación / acciones
  | 'home'
  | 'plus'
  | 'chevron-left'
  | 'chevron-right'
  | 'arrow-left'
  | 'x'
  | 'refresh'
  | 'logout'
  | 'sun'
  | 'moon'
  | 'search'
  // dominio ERP
  | 'box'          // productos / inventario
  | 'receipt'      // facturas
  | 'shopping-cart'// órdenes / ventas
  | 'history'      // movimientos de inventario
  | 'shield'       // auditoría
  | 'user'         // usuario / cliente
  | 'package-check'// stock / inventario
  | 'printer'      // imprimir
  | 'download'     // descargar PDF / plantilla
  | 'upload'       // subir archivo / importación masiva
  | 'alert-triangle' // error / stock bajo
  | 'check-circle'   // éxito
  | 'clock'          // ejecución / estado
  | 'trending-up'    // dashboard
  | 'message';       // asistente / chat

@Component({
  selector: 'app-icon',
  standalone: true,
  imports: [NgClass],
  template: `
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      [attr.stroke-width]="strokeWidth"
      stroke-linecap="round"
      stroke-linejoin="round"
      [attr.width]="size"
      [attr.height]="size"
      [attr.role]="label ? 'img' : null"
      [attr.aria-label]="label || null"
      [attr.aria-hidden]="label ? null : 'true'"
      [ngClass]="extraClasses"
    >
      @switch (name) {
        @case ('home') {
          <path d="M3 10.5 12 3l9 7.5" />
          <path d="M5 9.5V21h14V9.5" />
          <path d="M9 21v-6h6v6" />
        }
        @case ('plus') {
          <path d="M12 5v14M5 12h14" />
        }
        @case ('chevron-left') {
          <path d="m15 18-6-6 6-6" />
        }
        @case ('chevron-right') {
          <path d="m9 18 6-6-6-6" />
        }
        @case ('arrow-left') {
          <path d="M19 12H5" />
          <path d="m12 19-7-7 7-7" />
        }
        @case ('x') {
          <path d="M18 6 6 18M6 6l12 12" />
        }
        @case ('refresh') {
          <path d="M3 12a9 9 0 0 1 15.3-6.4L21 8" />
          <path d="M21 3v5h-5" />
          <path d="M21 12a9 9 0 0 1-15.3 6.4L3 16" />
          <path d="M3 21v-5h5" />
        }
        @case ('logout') {
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
          <path d="m16 17 5-5-5-5" />
          <path d="M21 12H9" />
        }
        @case ('sun') {
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
        }
        @case ('moon') {
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z" />
        }
        @case ('search') {
          <circle cx="11" cy="11" r="7" />
          <path d="m21 21-4.3-4.3" />
        }
        @case ('box') {
          <path d="m21 8-9-5-9 5 9 5 9-5Z" />
          <path d="M3 8v8l9 5 9-5V8" />
          <path d="M12 13v8" />
        }
        @case ('receipt') {
          <path d="M4 2h16v20l-2.5-1.5L15 22l-3-1.5L9 22l-2.5-1.5L4 22V2Z" />
          <path d="M8 7h8M8 11h8M8 15h5" />
        }
        @case ('shopping-cart') {
          <circle cx="9" cy="20" r="1.5" />
          <circle cx="18" cy="20" r="1.5" />
          <path d="M2 3h2l2.4 12.2a2 2 0 0 0 2 1.6h9.2a2 2 0 0 0 2-1.6L21 7H6" />
        }
        @case ('history') {
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <path d="M3 3v5h5" />
          <path d="M12 7v5l3.5 2" />
        }
        @case ('shield') {
          <path d="M12 3 4 6v6c0 5 3.4 8.3 8 9.5 4.6-1.2 8-4.5 8-9.5V6l-8-3Z" />
          <path d="m9 12 2 2 4-4" />
        }
        @case ('user') {
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21a8 8 0 0 1 16 0" />
        }
        @case ('package-check') {
          <path d="m21 8-9-5-9 5 9 5 9-5Z" />
          <path d="M3 8v8l9 5 9-5V8" />
          <path d="m9 13 2 2 4-4" />
        }
        @case ('printer') {
          <path d="M6 9V3h12v6" />
          <rect x="3" y="9" width="18" height="8" rx="2" />
          <path d="M6 17h12v4H6z" />
          <path d="M7 13h.01M11 13h.01" />
        }
        @case ('download') {
          <path d="M12 3v12" />
          <path d="m7 10 5 5 5-5" />
          <path d="M4 21h16" />
        }
        @case ('upload') {
          <path d="M12 15V3" />
          <path d="m7 8 5-5 5 5" />
          <path d="M4 21h16" />
        }
        @case ('alert-triangle') {
          <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
          <path d="M12 9v4M12 17h.01" />
        }
        @case ('check-circle') {
          <circle cx="12" cy="12" r="9" />
          <path d="m8.5 12.5 2.5 2.5 4.5-5" />
        }
        @case ('clock') {
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        }
        @case ('trending-up') {
          <path d="m3 17 6-6 4 4 8-8" />
          <path d="M17 7h4v4" />
        }
        @case ('message') {
          <path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" />
        }
      }
    </svg>
  `,
  styles: [`:host { display: inline-flex; line-height: 0; vertical-align: -0.125em; }`],
})
export class IconComponent {
  @Input({ required: true }) name!: IconName;
  /** Tamaño en px (ancho y alto). Por defecto 16. */
  @Input() size: number | string = 16;
  /** Grosor de trazo. Por defecto 2. */
  @Input() strokeWidth: number | string = 2;
  /** Texto alternativo; si se pasa, el icono deja de ser decorativo. */
  @Input() label?: string;
  /** Clases extra (color, margen, etc.). */
  @Input() extraClasses = '';
}
