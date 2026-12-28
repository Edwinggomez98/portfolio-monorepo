import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { DEMOS, Project } from '../../../../domain/models/portfolio-content';

/**
 * Demos en vivo: ERP Demo (/erp), Quote Generator (/cotizador) y Tech Workshop (Render).
 * Tres filas asimétricas (1 grande + 2 apiladas) en escritorio, apiladas en móvil.
 */
@Component({
  selector: 'app-demos',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './demos.component.html',
})
export class DemosComponent {
  private readonly failedImages = signal<ReadonlySet<string>>(new Set());
  readonly demos: Project[] = DEMOS;

  isMissingImage(demo: Project): boolean {
    return this.failedImages().has(demo.id);
  }

  onImageError(demo: Project): void {
    this.failedImages.update((failed) => {
      const next = new Set(failed);
      next.add(demo.id);
      return next;
    });
  }
}