import { Component, DestroyRef, inject, signal } from '@angular/core';
import { LandingHeaderComponent } from './components/landing-header/landing-header.component';
import { LandingFooterComponent } from './components/landing-footer/landing-footer.component';
import { HeroComponent } from './components/hero/hero.component';
import { CaseStudiesComponent } from './components/case-studies/case-studies.component';
import { ProjectListComponent } from './components/project-list/project-list.component';
import { DemosComponent } from './components/demos/demos.component';
import { ExperienceComponent } from './components/experience/experience.component';
import { SkillsComponent } from './components/skills/skills.component';
import { EducationComponent } from './components/education/education.component';

/**
 * Landing pública — sistema visual “Sistemas conectados”, solo modo oscuro.
 *
 * El chasis completo va dentro de `.landing` (clase que acota los tokens y los
 * estilos redefinidos en styles.scss), de modo que /erp y /cotizador conservan
 * sus propios tokens y componentes compartidos.
 *
 * Tema: `html.dark` obliga al chasis oscuro de la app; al salir se restaura el
 * valor previo para no alterar el tema que /erp o /cotizador tenían.
 */
@Component({
  selector: 'app-landing-page',
  standalone: true,
  imports: [
    LandingHeaderComponent,
    LandingFooterComponent,
    HeroComponent,
    CaseStudiesComponent,
    ProjectListComponent,
    DemosComponent,
    ExperienceComponent,
    SkillsComponent,
    EducationComponent,
  ],
  template: `
    <div class="landing min-h-screen flex flex-col">
      <app-landing-header />
      <main class="flex-1">
        <app-hero />
        <app-case-studies />
        <app-project-list />
        <app-demos />
        <app-experience />
        <app-skills />
        <app-education />
      </main>
      <app-landing-footer />
    </div>
  `,
})
export class LandingPageComponent {
  private readonly hadDarkClass = signal(false);
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    if (typeof document !== 'undefined') {
      const html = document.documentElement;
      this.hadDarkClass.set(html.classList.contains('dark'));
      html.classList.add('dark');
      this.destroyRef.onDestroy(() => {
        if (!this.hadDarkClass()) html.classList.remove('dark');
      });
    }
  }
}