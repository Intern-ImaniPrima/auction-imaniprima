import { Component, OnInit, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  LucideArrowDownUp,
  LucideArrowRight,
  LucideBuilding2,
  LucideCalendarCheck2,
  LucideEye,
  LucideEyeOff,
  LucideLockKeyhole,
  LucideMail,
  LucideServer,
  LucideShieldCheck,
  LucideUserRound,
} from '@lucide/angular';

import { ApiClientService } from '../../core/api-client.service';
import { authReturnUrl } from '../../core/auth-return-url';
import { reportNavigationFailure } from '../../core/navigation-result';
import { SessionService } from '../../core/session.service';
import { PasswordRequirements } from '../../shared/password-requirements/password-requirements';
import {
  newPasswordComposition,
  newPasswordLength,
  passwordByteLimit,
} from '../../core/password-validation';

type AuthView = 'login' | 'register';

@Component({
  selector: 'app-auth-page',
  imports: [
    ReactiveFormsModule,
    PasswordRequirements,
    RouterLink,
    LucideArrowDownUp,
    LucideArrowRight,
    LucideBuilding2,
    LucideCalendarCheck2,
    LucideEye,
    LucideEyeOff,
    LucideLockKeyhole,
    LucideMail,
    LucideServer,
    LucideShieldCheck,
    LucideUserRound,
  ],
  templateUrl: './auth-page.html',
  styleUrls: ['./auth-page.scss', './auth-mobile.scss'],
})
export class AuthPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly api = inject(ApiClientService);
  readonly session = inject(SessionService);

  readonly view = signal<AuthView>('login');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly mfaRequired = signal(false);
  readonly loginPasswordVisible = signal(false);
  readonly registerPasswordVisible = signal(false);

  readonly loginForm = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.maxLength(72), passwordByteLimit]],
    mfaCode: ['', [Validators.pattern(/^(?:\d{6}|[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{8}){3})$/)]],
  });

  readonly registerForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(120)]],
    email: ['', [Validators.required, Validators.email]],
    password: [
      '',
      [Validators.required, newPasswordLength, newPasswordComposition, passwordByteLimit],
    ],
    role: ['BUYER' as 'BUYER' | 'VENDOR', [Validators.required]],
  });

  ngOnInit(): void {
    this.api.checkHealth();
  }

  show(view: AuthView): void {
    this.error.set(null);
    this.mfaRequired.set(false);
    this.loginForm.controls.mfaCode.reset();
    this.view.set(view);
  }

  toggleLoginPassword(): void {
    this.loginPasswordVisible.update((visible) => !visible);
  }

  toggleRegisterPassword(): void {
    this.registerPasswordVisible.update((visible) => !visible);
  }

  login(): void {
    if (this.mfaRequired() && !this.loginForm.controls.mfaCode.value) {
      this.error.set('Masukkan kode autentikator atau kode pemulihan.');
      return;
    }
    if (this.loginForm.invalid || this.busy()) {
      this.loginForm.markAllAsTouched();
      return;
    }

    const value = this.loginForm.getRawValue();
    this.busy.set(true);
    this.error.set(null);

    this.session.login(value.email, value.password, value.mfaCode || undefined).subscribe({
      next: (data) => {
        this.busy.set(false);
        if ('mfaRequired' in data) {
          this.mfaRequired.set(true);
          return;
        }
        this.loginForm.reset();
        const target = data.user.mfaEnrollmentRequired
          ? this.session.homeRoute()
          : authReturnUrl(
              this.route.snapshot.queryParamMap.get('returnUrl'),
              this.session.homeRoute(),
            );
        reportNavigationFailure(this.router.navigateByUrl(target), () => {
          this.error.set(
            'Anda sudah masuk, tetapi halaman tujuan belum terbuka. Muat ulang halaman.',
          );
        });
      },
      error: (error) => {
        this.error.set(
          error?.status === 401
            ? 'Tidak dapat masuk. Periksa email, password, dan kode autentikasi, atau coba lagi nanti.'
            : error?.status === 429
              ? 'Terlalu banyak percobaan. Tunggu beberapa saat sebelum mencoba kembali.'
              : error?.error?.message || 'Login belum berhasil. Coba lagi nanti.',
        );
        this.busy.set(false);
      },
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
        reportNavigationFailure(this.router.navigateByUrl('/account/email-verification'), () => {
          this.error.set(
            'Akun sudah dibuat, tetapi halaman verifikasi belum terbuka. Masuk untuk melanjutkan.',
          );
        });
      },
      error: (error) => {
        this.error.set(error?.error?.message || 'Pendaftaran belum berhasil.');
        this.busy.set(false);
      },
    });
  }
}
