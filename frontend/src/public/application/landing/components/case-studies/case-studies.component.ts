import { Component, HostListener, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { CASE_STUDIES, CaseStudy, Project } from '../../../../domain/models/portfolio-content';

/**
 * Tres proyectos destacados como casos de estudio, con capturas grandes y
 * galería por proyecto. Cada caso tiene `id="project-<id>"` para enlazarlo
 * desde el diagrama del hero.
 */
@Component({
  selector: 'app-case-studies',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './case-studies.component.html',
})
export class CaseStudiesComponent {
  readonly studies: CaseStudy[] = CASE_STUDIES;
  readonly highlightedId = signal<string | null>(null);

  readonly galleryStudy = signal<CaseStudy | null>(null);
  readonly galleryIndex = signal(0);

  private readonly failedImages = signal<ReadonlySet<string>>(new Set());

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest('a[href^="#project-"]');
    if (!anchor) return;
    const id = anchor.getAttribute('href')!.replace('#project-', '');
    const study = this.studies.find((s) => s.project.id === id);
    if (!study) return;
    this.highlightedId.set(id);
    window.setTimeout(() => {
      if (this.highlightedId() === id) this.highlightedId.set(null);
    }, 2400);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.galleryStudy()) this.closeGallery();
  }

  openGallery(study: CaseStudy, index = 0): void {
    this.galleryIndex.set(index);
    this.galleryStudy.set(study);
    document.body.style.overflow = 'hidden';
  }

  closeGallery(): void {
    this.galleryStudy.set(null);
    document.body.style.overflow = '';
  }

  currentGallery(): string[] {
    return this.galleryStudy()?.project.gallery ?? [];
  }

  galleryImage(): string {
    return this.currentGallery()[this.galleryIndex()] ?? '';
  }

  galleryPrev(): void {
    const total = this.currentGallery().length;
    this.galleryIndex.update((i) => (i === 0 ? total - 1 : i - 1));
  }

  galleryNext(): void {
    const total = this.currentGallery().length;
    this.galleryIndex.update((i) => (i === total - 1 ? 0 : i + 1));
  }

  goToGalleryImage(index: number): void {
    this.galleryIndex.set(index);
  }

  onImageError(project: Project): void {
    this.failedImages.update((failed) => {
      const next = new Set(failed);
      next.add(project.id);
      return next;
    });
  }

  isMissingImage(project: Project): boolean {
    return this.failedImages().has(project.id);
  }
}