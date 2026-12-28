import { Component, DestroyRef, HostListener, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';

/**
 * Cabecera propia de la landing (solo modo oscuro, sin selector claro/oscuro).
 * No reutiliza `shared/header` para no alterar /cotizador ni /erp.
 */
@Component({
  selector: 'app-landing-header',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './landing-header.component.html',
})
export class LandingHeaderComponent {
  private readonly destroyRef = inject(DestroyRef);

  readonly mobileOpen = signal(false);
  readonly activeSection = signal<string>('hero');

  readonly links = [
    { href: '#projects', label: 'Projects' },
    { href: '#demos', label: 'Demos' },
    { href: '#experience', label: 'Experience' },
    { href: '#skills', label: 'Skills' },
    { href: '#contact', label: 'Contact' },
  ];

  constructor() {
    // Asegura la limpieza del observador si la landing se destruye.
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible?.target.id) this.activeSection.set(visible.target.id);
      },
      { rootMargin: '-30% 0px -60% 0px', threshold: [0, 0.2, 0.5, 1] },
    );
    const ids = ['hero', ...this.links.map((l) => l.href.slice(1))];
    const observe = () => {
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el) observer.observe(el);
      }
    };
    if (typeof document !== 'undefined') {
      queueMicrotask(observe);
    }
    this.destroyRef.onDestroy(() => observer.disconnect());
  }

  onNav(link: { href: string }): void {
    this.activeSection.set(link.href.slice(1));
    this.mobileOpen.set(false);
  }

  toggleMobile(): void {
    this.mobileOpen.update((open) => !open);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.mobileOpen.set(false);
  }

  downloadCV(): void {
    const link = document.createElement('a');
    link.href = '/assets/cv-edwing-gomez-en.pdf';
    link.download = 'cv-edwing-gomez-en.pdf';
    link.click();
  }
}