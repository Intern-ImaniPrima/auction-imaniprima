import { Component, ElementRef, OnInit, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AppIcon } from '../../shared/icon/icon';

import { ApiClientService } from '../../core/api-client.service';
import { AuthApiService } from '../../core/auth-api.service';
import {
  authReturnUrl,
  forgetAuthReturnUrl,
  rememberAuthReturnUrl,
  savedAuthReturnUrl,
} from '../../core/auth-return-url';
import { reportNavigationFailure } from '../../core/navigation-result';
import { SessionService } from '../../core/session.service';
import { PasswordRequirements } from '../../shared/password-requirements/password-requirements';
import {
  newPasswordComposition,
  newPasswordLength,
  passwordByteLimit,
} from '../../core/password-validation';

type AuthView = 'login' | 'register';

/** "Coba lagi dalam sekitar N menit." from the rate limiter's retryAfterSeconds. */
export function retryAfterCopy(seconds: unknown): string {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return 'Tunggu beberapa saat sebelum mencoba kembali.';
  if (value < 60) return 'Coba lagi dalam kurang dari satu menit.';
  return `Coba lagi dalam sekitar ${Math.ceil(value / 60)} menit.`;
}

@Component({
  selector: 'app-auth-page',
  imports: [ReactiveFormsModule, PasswordRequirements, RouterLink, AppIcon],
  templateUrl: './auth-page.html',
  styleUrls: ['./auth-page.scss', './auth-mobile.scss'],
})
export class AuthPage implements OnInit {
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly authApi = inject(AuthApiService);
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
              this.route.snapshot.queryParamMap.get('returnUrl') ||
                savedAuthReturnUrl(data.user.id),
              this.session.homeRoute(),
            );
        reportNavigationFailure(this.router.navigateByUrl(target), () => {
          this.error.set(
            'Anda sudah masuk, tetapi halaman tujuan belum terbuka. Muat ulang halaman.',
          );
        });
        forgetAuthReturnUrl(data.user.id);
      },
      error: (error) => {
        this.error.set(
          error?.status === 401
            ? // Same copy for a wrong password and a throttled account, so neither is revealed.
              this.mfaRequired()
              ? 'Tidak dapat masuk. Periksa kode autentikasi, atau coba lagi nanti.'
              : 'Tidak dapat masuk. Periksa email dan password, atau coba lagi nanti.'
            : error?.status === 429
              ? `Terlalu banyak percobaan. ${retryAfterCopy(error?.error?.retryAfterSeconds)}`
              : error?.error?.message || 'Login belum berhasil. Coba lagi nanti.',
        );
        this.busy.set(false);
      },
    });
  }

  register(): void {
    if (this.busy()) return;
    if (this.registerForm.invalid) {
      this.registerForm.markAllAsTouched();
      this.error.set('Periksa kembali isian yang ditandai sebelum membuat akun.');
      const invalid = Object.entries(this.registerForm.controls).find(
        ([, control]) => control.invalid,
      );
      (this.host.nativeElement as HTMLElement)
        .querySelector<HTMLInputElement>(`#register-${invalid?.[0]}`)
        ?.focus();
      return;
    }

    const value = this.registerForm.getRawValue();
    this.busy.set(true);
    this.error.set(null);

    this.session.register(value.name, value.email, value.password, value.role).subscribe({
      next: (data) => {
        const returnUrl = authReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl'), '');
        rememberAuthReturnUrl(data.user.id, returnUrl);
        this.registerForm.controls.password.reset();
        this.authApi.requestEmailVerification(data.user.email).subscribe({
          next: () => this.openVerification(returnUrl, true),
          error: () => this.openVerification(returnUrl, false),
        });
      },
      error: (error) => {
        this.error.set(error?.error?.message || 'Pendaftaran belum berhasil.');
        this.busy.set(false);
      },
    });
  }

  readonly verificationQuery = () => {
    const returnUrl = authReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl'), '');
    return returnUrl ? { returnUrl } : null;
  };

  registerPasswordError(): string {
    const password = this.registerForm.controls.password;
    if (password.hasError('required')) return 'Buat password untuk melindungi akun Anda.';
    if (password.hasError('passwordBytes'))
      return 'Password tidak dapat digunakan. Gunakan password lain.';
    if (password.hasError('minlength'))
      return 'Gunakan minimal 8 karakter, termasuk angka dan simbol.';
    return 'Tambahkan angka dan simbol pada password Anda.';
  }

  private openVerification(returnUrl: string, verificationRequested: boolean): void {
    this.busy.set(false);
    const target = returnUrl
      ? `/account/email-verification?returnUrl=${encodeURIComponent(returnUrl)}`
      : '/account/email-verification';
    reportNavigationFailure(
      this.router.navigateByUrl(target, { state: { verificationRequested } }),
      () =>
        this.error.set(
          'Akun sudah dibuat, tetapi halaman verifikasi belum terbuka. Masuk untuk melanjutkan.',
        ),
    );
  }
}
