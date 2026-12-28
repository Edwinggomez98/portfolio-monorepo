import { Component, Input, signal, computed, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Project } from './project.model';

@Component({
  selector: 'app-project-group',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './project-group.component.html',
})
export class ProjectGroupComponent {
  private readonly projectsSignal = signal<Project[]>([]);

  @Input({ required: true })
  set projects(value: Project[]) {
    this.projectsSignal.set(value);
    this.currentIndex.set(0);
  }
  get projects(): Project[] {
    return this.projectsSignal();
  }

  @Input() label = 'Projects';

  currentIndex = signal(0);
  galleryOpen = signal(false);
  galleryIndex = signal(0);

  readonly totalProjects = computed(() => this.projectsSignal().length);
  readonly currentProject = computed(() => this.projectsSignal()[this.currentIndex()]);
  readonly activeGallery = computed(() => this.currentProject().gallery ?? []);
  readonly currentGalleryImage = computed(() => this.activeGallery()[this.galleryIndex()]);

  isPlaceholder(imageUrl: string): boolean {
    return imageUrl.includes('placeholder');
  }

  hasGallery(project: Project): boolean {
    return (project.gallery?.length ?? 0) > 0;
  }

  openGallery(startIndex = 0): void {
    this.galleryIndex.set(startIndex);
    this.galleryOpen.set(true);
  }

  closeGallery(): void {
    this.galleryOpen.set(false);
  }

  galleryPrev(): void {
    const total = this.activeGallery().length;
    this.galleryIndex.update((i) => (i === 0 ? total - 1 : i - 1));
  }

  galleryNext(): void {
    const total = this.activeGallery().length;
    this.galleryIndex.update((i) => (i === total - 1 ? 0 : i + 1));
  }

  goToGalleryImage(index: number): void {
    this.galleryIndex.set(index);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.galleryOpen()) {
      this.closeGallery();
    }
  }

  prev(): void {
    this.currentIndex.update((i) => (i === 0 ? this.projects.length - 1 : i - 1));
  }

  next(): void {
    this.currentIndex.update((i) => (i === this.projects.length - 1 ? 0 : i + 1));
  }

  goTo(index: number): void {
    this.currentIndex.set(index);
  }

  trackByProjectId(_: number, project: Project): number {
    return project.id;
  }
}
