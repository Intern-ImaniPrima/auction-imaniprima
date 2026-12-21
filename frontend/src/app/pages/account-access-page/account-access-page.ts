import { ButtonDirective } from '../../shared/button/button.directive';
import { DatePipe } from '@angular/common';
import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink, UrlTree } from '@angular/router';
import { AppIcon } from '../../shared/icon/icon';
import { AccountSettingsNav } from '../../shared/account-settings-nav/account-settings-nav';
import { map } from 'rxjs';

import { ApiClientService } from '../../core/api-client.service';
import { AuthApiService, AuthDelivery } from '../../core/auth-api.service';
import { SessionService } from '../../core/session.service';
import { authReturnUrl, savedAuthReturnUrl } from '../../core/auth-return-url';
import { PasswordRequirements } from '../../shared/password-requirements/password-requirements';
import {
  newPasswordComposition,
  newPasswordLength,
  passwordByteLimit,
} from '../../core/password-validation';

type AccountAccessOperation = 'forgot-password' | 'reset-password' | 'email-verification';

@Component({
  selector: 'app-account-access-page',
  imports: [
    DatePipe,
    ReactiveFormsModule,
    PasswordRequirements,
    RouterLink,
    AppIcon,
    ButtonDirective,
    AccountSettingsNav,
  ],
  templateUrl: './account-access-page.html',
  styleUrls: ['./account-access-page.scss', './account-access-seller-clean.scss'],
})
export class AccountAccessPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly fb = inject(FormBuilder);
  private readonly authApi = inject(AuthApiService);

  readonly api = inject(ApiClientService);
  readonly session = inject(SessionService);

  readonly operation = toSignal(
    this.route.data.pipe(map((data) => data['operation'] as AccountAccessOperation)),
    {
      initialValue: this.route.snapshot.data['operation'] as AccountAccessOperation,
    },
  );
  readonly token = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('token')?.trim() || null)),
    {
      initialValue: this.route.snapshot.queryParamMap.get('token')?.trim() || null,
    },
  );

  readonly busy = signal(false);
  readonly completed = signal(false);
  readonly error = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);
  readonly devActionUrl = signal<UrlTree | null>(null);
  readonly devExpiresAt = signal<string | null>(null);
  readonly passwordVisible = signal(false);
  readonly confirmPasswordVisible = signal(false);
  private previousRouteToken: string | null;

  readonly emailForm = this.fb.nonNullable.group({
    email: [
      this.session.mode() === 'api' ? this.session.user().email : '',
      [Validators.required, Validators.email],
    ],
  });

  readonly passwordForm = this.fb.nonNullable.group({
    password: [
      '',
      [Validators.required, newPasswordLength, newPasswordComposition, passwordByteLimit],
    ],
    confirmPassword: ['', [Validators.required]],
  });

  readonly isGuestLayout = computed(() => !this.session.isActiveSession());
  readonly isEmailVerification = computed(() => this.operation() === 'email-verification');
  readonly hasToken = computed(() => Boolean(this.token()));
  readonly emailVerifiedAt = computed(() => this.session.user().emailVerifiedAt || null);
  readonly isEmailVerified = computed(() => Boolean(this.emailVerifiedAt()));
  readonly kicker = computed(() => {
    if (this.operation() === 'forgot-password') return 'Pemulihan akun';
    if (this.operation() === 'reset-password') return 'Keamanan akun';
    return 'Verifikasi akun';
  });
  readonly title = computed(() => {
    if (this.operation() === 'forgot-password') return 'Pulihkan akun';
    if (this.operation() === 'reset-password') return 'Buat password baru';
    return this.hasToken() ? 'Verifikasi email' : 'Amankan email akun';
  });
  readonly description = computed(() => {
    if (this.operation() === 'forgot-password') {
      return 'Masukkan email akun. Kami akan mengirim tautan untuk membuat password baru.';
    }

    if (this.operation() === 'reset-password') {
      return 'Gunakan password baru yang belum pernah dipakai pada akun ini.';
    }

    if (this.hasToken()) {
      return 'Konfirmasi tautan untuk memastikan alamat email ini benar-benar milik Anda.';
    }

    return 'Email terverifikasi membantu menjaga keamanan akun dan pemulihan akses.';
  });
  readonly continuation = computed(() =>
    authReturnUrl(
      this.route.snapshot.queryParamMap.get('returnUrl') ||
        savedAuthReturnUrl(this.session.user().id),
      '',
    ),
  );
  readonly backRoute = computed(() => {
    const target = this.continuation();
    return this.session.isActiveSession()
      ? this.router.parseUrl(target || this.session.homeRoute())
      : this.router.createUrlTree(['/auth'], { queryParams: target ? { returnUrl: target } : {} });
  });
  readonly backLabel = computed(() =>
    this.session.isActiveSession() ? 'Lanjutkan' : 'Masuk untuk melanjutkan',
  );
  passwordsDoNotMatch(): boolean {
    const value = this.passwordForm.getRawValue();
    return Boolean(value.confirmPassword) && value.password !== value.confirmPassword;
  }

  togglePasswordVisibility(): void {
    this.passwordVisible.update((visible) => !visible);
  }

  toggleConfirmPasswordVisibility(): void {
    this.confirmPasswordVisible.update((visible) => !visible);
  }

  constructor() {
    this.previousRouteToken = this.token();

    effect(() => {
      const routeToken = this.token();

      if (routeToken && routeToken !== this.previousRouteToken) {
        this.resetFeedback();
      }

      this.previousRouteToken = routeToken;
    });
  }

  ngOnInit(): void {
    this.api.checkHealth();
    const state = this.router.getCurrentNavigation()?.extras.state ?? window.history.state;
    if (this.isEmailVerification() && !this.hasToken() && state?.verificationRequested === true) {
      const pending = this.authApi.verificationDelivery();
      if (pending?.email === this.session.user().email) {
        this.finishDelivery(
          pending.delivery,
          '/auth/verify-email',
          'Tautan verifikasi sudah dikirim. Periksa kotak masuk email Anda.',
        );
        this.authApi.verificationDelivery.set(null);
      }
    } else if (this.isEmailVerification() && state?.verificationRequested === false) {
      this.error.set(
        'Akun sudah dibuat, tetapi email verifikasi belum terkirim. Gunakan Kirim tautan verifikasi untuk mencoba lagi.',
      );
    }
  }

  submitEmailRequest(): void {
    if (this.emailForm.invalid || this.busy()) {
      this.emailForm.markAllAsTouched();
      return;
    }

    const email = this.emailForm.controls.email.value.trim().toLowerCase();
    this.beginRequest();

    this.authApi.requestEmailVerification(email).subscribe({
      next: (delivery) => {
        this.finishDelivery(
          delivery,
          '/auth/verify-email',
          'Jika email dapat diverifikasi, tautan verifikasi telah dikirim.',
        );
      },
      error: (error) => this.finishWithError(error, 'Tautan verifikasi belum dapat dikirim.'),
    });
  }

  confirmEmail(): void {
    const token = this.token();

    if (!token || this.busy()) {
      this.error.set('Tautan verifikasi tidak lengkap. Minta tautan baru untuk melanjutkan.');
      return;
    }

    this.beginRequest();
    this.authApi.confirmEmailVerification(token).subscribe({
      next: () => {
        this.busy.set(false);
        this.completed.set(true);
        this.successMessage.set(
          'Email berhasil diverifikasi. Status keamanan akun sudah diperbarui.',
        );

        if (this.session.mode() === 'api') {
          this.session.refreshCurrentUser().subscribe({
            error: () => undefined,
          });
        }
      },
      error: (error) =>
        this.finishWithError(
          error,
          'Tautan verifikasi tidak valid atau sudah kedaluwarsa. Minta tautan baru.',
        ),
    });
  }

  submitForgotPassword(): void {
    if (this.emailForm.invalid || this.busy()) {
      this.emailForm.markAllAsTouched();
      return;
    }

    const email = this.emailForm.controls.email.value.trim().toLowerCase();
    this.beginRequest();

    this.authApi.forgotPassword(email).subscribe({
      next: (delivery) => {
        this.finishDelivery(
          delivery,
          '/auth/reset-password',
          'Jika email terdaftar, tautan reset password telah dikirim.',
        );
      },
      error: (error) =>
        this.finishWithError(error, 'Permintaan reset password belum dapat diproses.'),
    });
  }

  submitResetPassword(): void {
    const token = this.token();
    const value = this.passwordForm.getRawValue();

    if (!token || this.passwordForm.invalid || this.passwordsDoNotMatch() || this.busy()) {
      this.passwordForm.markAllAsTouched();

      if (!token) {
        this.error.set('Tautan reset tidak lengkap. Minta tautan baru untuk melanjutkan.');
      }
      return;
    }

    this.beginRequest();
    this.authApi.resetPassword(token, value.password).subscribe({
      next: () => {
        if (this.session.isActiveSession()) {
          this.session.logout().subscribe({
            next: () => this.completePasswordReset(),
            error: () => {
              this.session.clearLocalSession();
              this.completePasswordReset();
              this.error.set(
                'Konfirmasi logout tidak tersedia. Sesi lokal telah ditutup; silakan masuk kembali.',
              );
            },
          });
          return;
        }

        this.completePasswordReset();
      },
      error: (error) =>
        this.finishWithError(
          error,
          'Tautan reset tidak valid atau sudah kedaluwarsa. Minta tautan baru.',
        ),
    });
  }

  startOver(): void {
    this.resetFeedback();
  }

  private resetFeedback(): void {
    this.completed.set(false);
    this.error.set(null);
    this.successMessage.set(null);
    this.devActionUrl.set(null);
    this.devExpiresAt.set(null);
  }

  private beginRequest(): void {
    this.busy.set(true);
    this.completed.set(false);
    this.error.set(null);
    this.successMessage.set(null);
    this.devActionUrl.set(null);
    this.devExpiresAt.set(null);
  }

  private finishDelivery(delivery: AuthDelivery, targetPath: string, message: string): void {
    this.busy.set(false);
    this.completed.set(true);
    this.successMessage.set(message);

    if (!delivery.devPreview) {
      return;
    }

    const route = this.router.createUrlTree([targetPath], {
      queryParams: {
        token: delivery.devPreview.token,
        ...(this.continuation() ? { returnUrl: this.continuation() } : {}),
      },
    });

    this.devActionUrl.set(route);
    this.devExpiresAt.set(delivery.devPreview.expiresAt);
  }

  private finishWithError(error: unknown, fallback: string): void {
    const response = error as { error?: { message?: string } };
    this.busy.set(false);
    this.error.set(response.error?.message || fallback);
  }

  private completePasswordReset(): void {
    this.passwordForm.reset();
    this.busy.set(false);
    this.completed.set(true);
    this.successMessage.set(
      'Password berhasil diperbarui. Seluruh sesi lama telah dihentikan untuk keamanan akun.',
    );
  }
}
