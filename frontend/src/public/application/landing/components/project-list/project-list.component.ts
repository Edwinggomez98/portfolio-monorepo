import { Component, HostListener, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { MORE_PROJECTS, Project } from '../../../../domain/models/portfolio-content';

/**
 * Lista compacta del resto de proyectos (no tarjetas).
 * Cada fila tiene `id="project-<id>"` para que el diagrama del hero pueda
 * enlazarla y resaltarla brevemente.
 */
@Component({
  selector: 'app-project-list',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './project-list.component.html',
})
export class ProjectListComponent {
  readonly projects = MORE_PROJECTS;
  readonly highlightedId = signal<string | null>(null);

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest('a[href^="#project-"]');
    if (!anchor) return;
    const id = anchor.getAttribute('href')!.replace('#project-', '');
    if (!this.projects.some((p) => p.id === id)) return;
    this.highlightedId.set(id);
    window.setTimeout(() => {
      if (this.highlightedId() === id) this.highlightedId.set(null);
    }, 2400);
  }

  trackById(_: number, project: Project): string {
    return project.id;
  }
}