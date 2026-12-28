import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  ALL_PROJECTS,
  DIAGRAM_NODES,
  DiagramNode,
  Project,
  QUICK_TECHS,
  projectsForNode,
} from '../../../../domain/models/portfolio-content';
import { SystemsDiagramComponent } from '../systems-diagram/systems-diagram.component';

/**
 * Hero de la landing: nombre, propuesta de valor, diagrama “Sistemas conectados”
 * y botones a proyectos y CV. Conserva los textos y datos existentes.
 */
@Component({
  selector: 'app-hero',
  standalone: true,
  imports: [CommonModule, SystemsDiagramComponent],
  templateUrl: './hero.component.html',
})
export class HeroComponent {
  readonly nodes = DIAGRAM_NODES;
  readonly quickTechs = QUICK_TECHS;
  readonly selected = signal<DiagramNode['id'] | null>(null);

  /** Proyectos que usan la tecnología seleccionada (nodo o chip). */
  readonly matchedProjects = signal<Project[]>([]);
  readonly selectedLabel = signal<string>('');

  /** Referencia estable para el hijo (evita re-crear la función en cada CD). */
  readonly selectNode = (id: DiagramNode['id']): void => {
    if (this.selected() === id) {
      this.clear();
      return;
    }
    this.selected.set(id);
    const node = DIAGRAM_NODES.find((n) => n.id === id)!;
    this.selectedLabel.set(node.label);
    this.matchedProjects.set(projectsForNode(id));
  };

  selectTech(tech: string): void {
    const projectIds = ALL_PROJECTS.filter((p) => p.tags.includes(tech));
    if (this.selectedLabel() === tech && this.selected() === null) {
      this.clear();
      return;
    }
    // Enlaza el chip con el nodo del diagrama al que pertenece la tecnología.
    const node = DIAGRAM_NODES.find((n) => n.techs.some((t) => t.toLowerCase() === tech.toLowerCase()));
    this.selected.set(node?.id ?? null);
    this.selectedLabel.set(tech);
    this.matchedProjects.set(projectIds);
  }

  clear(): void {
    this.selected.set(null);
    this.selectedLabel.set('');
    this.matchedProjects.set([]);
  }

  isTechActive(tech: string): boolean {
    return this.selectedLabel() === tech;
  }
}