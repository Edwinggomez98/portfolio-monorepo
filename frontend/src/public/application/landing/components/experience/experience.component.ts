import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { EXPERIENCE } from '../../../../domain/models/portfolio-content';

/**
 * Experiencia resumida (2 roles). Conserva los datos originales.
 */
@Component({
  selector: 'app-experience',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './experience.component.html',
})
export class ExperienceComponent {
  readonly experiences = EXPERIENCE;
}