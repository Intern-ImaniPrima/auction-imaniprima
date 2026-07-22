import { Component, OnInit, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import {
  LucideArrowRight,
  LucideBuilding2,
  LucideLockKeyhole,
  LucideMail,
  LucideServer,
  LucideUserRound
} from '@lucide/angular';

import { ApiClientService } from '../../core/api-client.service';
import { SessionService } from '../../core/session.service';

type AuthView = 'login' | 'register';

@Component({
  selector: 'app-auth-page',
  imports: [
    ReactiveFormsModule,
    LucideArrowRight,
    LucideBuilding2,
    LucideLockKeyhole,
    LucideMail,
    LucideServer,
    LucideUserRound
  ],
  templateUrl: './auth-page.html',
  styleUrl: './auth-page.scss'
})
export class AuthPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  readonly api = inject(ApiClientService);
  readonly session = inject(SessionService);

  readonly view = signal<AuthView>('login');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  readonly loginForm = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(8)]]
  });

  readonly registerForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(120)]],
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(8)]],
    role: ['BUYER' as 'BUYER' | 'VENDOR', [Validators.required]]
  });

  ngOnInit(): void {
    this.api.checkHealth();
  }

  show(view: AuthView): void {
    this.error.set(null);
    this.view.set(view);
  }

  login(): void {
    if (this.loginForm.invalid || this.busy()) {
      this.loginForm.markAllAsTouched();
      return;
    }

    const value = this.loginForm.getRawValue();
    this.busy.set(true);
    this.error.set(null);

    this.session.login(value.email, value.password).subscribe({
      next: () => {
        this.busy.set(false);
        this.router.navigateByUrl(this.session.homeRoute());
      },
      error: (error) => {
        this.error.set(error?.error?.message || 'Email atau password tidak sesuai.');
        this.busy.set(false);
      }
    });
  }

  register(): void {
    if (this.registerForm.invalid || this.busy()) {
      this.registerForm.markAllAsTouched();
      return;
    }

    const value = this.registerForm.getRawValue();
    this.busy.set(true);
    this.error.set(null);

    this.session.register(value.name, value.email, value.password, value.role).subscribe({
      next: () => {
        this.busy.set(false);
        this.router.navigateByUrl(this.session.homeRoute());
      },
      error: (error) => {
        this.error.set(error?.error?.message || 'Pendaftaran belum berhasil.');
        this.busy.set(false);
      }
    });
  }
}
