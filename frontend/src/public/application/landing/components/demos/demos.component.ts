import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';

interface Demo {
  id: string;
  title: string;
  description: string;
  imageUrl: string;
  link: string;
  external: boolean;
  tags: string[];
  placeholderColor: string;
}

@Component({
  selector: 'app-demos',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './demos.component.html',
})
export class DemosComponent {
  private readonly failedImages = signal<ReadonlySet<string>>(new Set());

  readonly demos: Demo[] = [
    {
      id: 'erp',
      title: 'ERP Demo',
      description:
        'Interactive ERP/POS demo with products, orders, invoices, audit trail and role-based access.',
      imageUrl: '/assets/demos/erp-demo.png',
      link: '/erp',
      external: false,
      tags: ['Angular', 'NestJS', 'PostgreSQL'],
      placeholderColor: 'from-indigo-400 to-indigo-600',
    },
    {
      id: 'taller',
      title: 'Taller Tecnológico',
      description:
        'Store and workshop management system: inventory, sales and service orders.',
      imageUrl: '/assets/demos/taller-tecnologico.png',
      link: 'https://tallertecnologico-front.onrender.com/',
      external: true,
      tags: ['Angular', 'Responsive', 'Render'],
      placeholderColor: 'from-cyan-400 to-sky-600',
    },
    {
      id: 'cotizador',
      title: 'Quote Generator',
      description:
        'Generate professional quotes with reactive state management and one-click PDF download.',
      imageUrl: '/assets/demos/cotizador.png',
      link: '/cotizador',
      external: false,
      tags: ['NgRx Store', 'jsPDF', 'Angular 19'],
      placeholderColor: 'from-emerald-400 to-emerald-600',
    },
  ];

  isMissingImage(demo: Demo): boolean {
    return this.failedImages().has(demo.id);
  }

  onImageError(demo: Demo): void {
    this.failedImages.update((failed) => {
      const next = new Set(failed);
      next.add(demo.id);
      return next;
    });
  }
}
