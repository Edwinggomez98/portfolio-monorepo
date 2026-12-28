import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { DIAGRAM_EDGES, DIAGRAM_NODES, DiagramNode } from '../../../../domain/models/portfolio-content';

interface LayoutNode extends DiagramNode {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface EdgeLine {
  key: string;
  from: DiagramNode['id'];
  to: DiagramNode['id'];
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface DiagramLayout {
  id: 'desktop' | 'mobile';
  viewBox: string;
  wrapperClass: string;
  nodes: LayoutNode[];
  edges: EdgeLine[];
}

/**
 * Diagrama “Sistemas conectados” (SVG interactivo).
 * - Cada nodo es un `<button>` nativo dentro del SVG: foco con Tab, activación
 *   con Enter/Espacio, estado expuesto con `aria-pressed`.
 * - Las conexiones se iluminan (acento) al seleccionar un nodo; las demás se atenúan.
 * - Dos disposiciones del mismo diagrama: escritorio (720×440) y móvil (360×430),
 *   con etiquetas a tamaño legible en 360 px.
 * - Componente presentacional: el estado vive en la landing (`selected`).
 */
@Component({
  selector: 'app-systems-diagram',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './systems-diagram.component.html',
})
export class SystemsDiagramComponent {
  @Input({ required: true }) selected!: DiagramNode['id'] | null;
  @Input({ required: true }) onSelect!: (id: DiagramNode['id']) => void;

  readonly labels: Record<DiagramNode['id'], string> = {
    frontend: 'Frontend',
    api: 'API',
    queues: 'Queues',
    database: 'Database',
    legacy: 'Legacy systems',
  };

  readonly desktop: DiagramLayout = this.buildLayout(
    'desktop',
    '0 0 720 440',
    'hidden md:block',
    DIAGRAM_NODES,
  );

  readonly mobile: DiagramLayout = this.buildLayout(
    'mobile',
    '0 0 360 430',
    'md:hidden',
    [
      { id: 'frontend', label: 'Frontend', techs: [], connections: [], x: 8, y: 8, width: 156, height: 56 },
      { id: 'legacy', label: 'Legacy systems', techs: [], connections: [], x: 196, y: 8, width: 156, height: 56 },
      { id: 'api', label: 'API', techs: [], connections: [], x: 8, y: 182, width: 156, height: 56 },
      { id: 'database', label: 'Database', techs: [], connections: [], x: 196, y: 182, width: 156, height: 56 },
      { id: 'queues', label: 'Queues', techs: [], connections: [], x: 8, y: 356, width: 156, height: 56 },
    ],
  );

  readonly layouts: DiagramLayout[] = [this.desktop, this.mobile];

  private buildLayout(
    id: DiagramLayout['id'],
    viewBox: string,
    wrapperClass: string,
    nodes: LayoutNode[],
  ): DiagramLayout {
    const edges: EdgeLine[] = DIAGRAM_EDGES.map((edge) => {
      const a = nodes.find((n) => n.id === edge.from)!;
      const b = nodes.find((n) => n.id === edge.to)!;
      const ax = a.x + a.width / 2;
      const ay = a.y + a.height / 2;
      const bx = b.x + b.width / 2;
      const by = b.y + b.height / 2;
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;
      const pad = 5;
      // Recorte hasta el borde de la caja en el eje dominante.
      const startX = Math.abs(dx) >= Math.abs(dy) ? ax + ux * (a.width / 2 + pad) : ax + ux * (a.height / 2 + pad);
      const startY = Math.abs(dx) >= Math.abs(dy) ? ay + uy * (a.height / 2 + pad) : ay + uy * (a.height / 2 + pad);
      const endX = Math.abs(dx) >= Math.abs(dy) ? bx - ux * (b.width / 2 + pad) : bx - ux * (b.height / 2 + pad);
      const endY = Math.abs(dx) >= Math.abs(dy) ? by - uy * (b.height / 2 + pad) : by - uy * (b.height / 2 + pad);
      return {
        key: `${edge.from}-${edge.to}`,
        from: edge.from,
        to: edge.to,
        x1: startX,
        y1: startY,
        x2: endX,
        y2: endY,
      };
    });
    return { id, viewBox, wrapperClass, nodes, edges };
  }

  isEdgeActive(edge: EdgeLine): boolean {
    if (!this.selected) return false;
    return edge.from === this.selected || edge.to === this.selected;
  }

  isNodeActive(id: DiagramNode['id']): boolean {
    return this.selected === id;
  }

  clearSelection(): void {
    if (this.selected) this.onSelect(this.selected);
  }
}