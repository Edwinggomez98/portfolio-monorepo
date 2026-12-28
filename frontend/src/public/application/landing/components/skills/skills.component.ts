import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { EXTRA_SKILLS, SKILL_CATEGORIES } from '../../../../domain/models/portfolio-content';

/**
 * Skills sin porcentajes ni barras: solo tecnologías agrupadas por área.
 */
@Component({
  selector: 'app-skills',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './skills.component.html',
})
export class SkillsComponent {
  readonly categories = SKILL_CATEGORIES;
  readonly extraSkills = EXTRA_SKILLS;
}