import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormBuilder, Validators } from '@angular/forms';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { environment } from '../../../../../environments/environment';

/**
 * Pie y sección de contacto de la landing.
 * Conserva el formulario (FormBuilder + validaciones + Formspree) y los datos
 * de contacto de `shared/footer`, pero con tokens propios de la landing.
 */
@Component({
  selector: 'app-landing-footer',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink],
  templateUrl: './landing-footer.component.html',
})
export class LandingFooterComponent {
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpClient);

  readonly contactForm = this.fb.group({
    name: ['', [Validators.required, Validators.minLength(2)]],
    email: ['', [Validators.required, Validators.email]],
    message: ['', [Validators.required, Validators.minLength(10)]],
  });

  submitted = false;
  sending = false;
  errorMessage = '';

  readonly links = [
    { href: '#hero', label: 'Home' },
    { href: '#projects', label: 'Projects' },
    { href: '#demos', label: 'Demos' },
    { href: '#experience', label: 'Experience' },
    { href: '#skills', label: 'Skills' },
  ];

  get currentYear(): number {
    return new Date().getFullYear();
  }

  onSubmit(): void {
    this.errorMessage = '';
    if (this.contactForm.invalid) {
      this.contactForm.markAllAsTouched();
      return;
    }

    const formId = environment.formspreeId?.trim();
    if (!formId) {
      this.errorMessage = 'The contact form is not configured yet. Please email me directly instead.';
      return;
    }

    const payload = this.contactForm.getRawValue();
    this.sending = true;
    this.http
      .post(
        `https://formspree.io/f/${formId}`,
        {
          name: payload.name,
          email: payload.email,
          message: payload.message,
          _subject: `Portfolio contact from ${payload.name}`,
        },
        { headers: new HttpHeaders({ Accept: 'application/json' }) },
      )
      .subscribe({
        next: () => {
          this.sending = false;
          this.submitted = true;
          this.contactForm.reset();
        },
        error: (error: HttpErrorResponse) => {
          this.sending = false;
          const formspreeError = error.error?.errors?.[0]?.message;
          this.errorMessage =
            formspreeError ||
            'Could not send your message. Please try again or email me directly.';
        },
      });
  }

  hasError(field: string, error: string): boolean {
    const control = this.contactForm.get(field);
    return !!(control?.hasError(error) && control?.touched);
  }
}