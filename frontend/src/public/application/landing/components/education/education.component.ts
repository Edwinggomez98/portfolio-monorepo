import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { CERTIFICATIONS, EDUCATION } from '../../../../domain/models/portfolio-content';

/**
 * Educación y certificaciones. Conserva los datos originales.
 */
@Component({
  selector: 'app-education',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './education.component.html',
})
export class EducationComponent {
  readonly educations = EDUCATION;
  readonly certifications = CERTIFICATIONS;
}