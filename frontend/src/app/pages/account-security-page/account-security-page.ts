import { Component, HostListener, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AppIcon } from '../../shared/icon/icon';
import { MfaApiService, MfaSetup, MfaStatus, MfaChange } from '../../core/mfa-api.service';
import { SessionService } from '../../core/session.service';
import {
  newPasswordComposition,
  newPasswordLength,
  passwordByteLimit,
} from '../../core/password-validation';
import { AppFeedback } from '../../shared/feedback/feedback';
import { Spinner } from '../../shared/spinner/spinner';

@Component({
  selector: 'app-account-security-page',
  imports: [Spinner, DatePipe, ReactiveFormsModule, RouterLink, AppIcon, AppFeedback],
  templateUrl: './account-security-page.html',
  styleUrl: './account-security-page.scss',
})
export class AccountSecurityPage implements OnInit {
  readonly session = inject(SessionService);
  private readonly mfa = inject(MfaApiService);
  private readonly fb = inject(FormBuilder);
  readonly status = signal<MfaStatus | null>(null);
  readonly setup = signal<MfaSetup | null>(null);
  readonly recoveryCodes = signal<string[]>([]);
  readonly codesSaved = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly message = signal<string | null>(null);
  readonly action = signal<'recovery' | 'disable' | null>(null);
  readonly passwordForm = this.fb.nonNullable.group({
    password: ['', [Validators.required, passwordByteLimit]],
  });
  readonly confirmForm = this.fb.nonNullable.group({
    code: ['', [Validators.required, Validators.pattern(/^\d{6}$/)]],
  });
  readonly changeForm = this.fb.nonNullable.group({
    password: ['', [Validators.required, passwordByteLimit]],
    code: [
      '',
      [Validators.required, Validators.pattern(/^(?:\d{6}|[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{8}){3})$/)],
    ],
  });

  readonly newPasswordForm = this.fb.nonNullable.group(
    {
      currentPassword: ['', [Validators.required, passwordByteLimit]],
      newPassword: [
        '',
        [Validators.required, newPasswordLength, newPasswordComposition, passwordByteLimit],
      ],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: [samePassword] },
  );

  ngOnInit(): void {
    if (this.session.mode() !== 'api') return;
    this.busy.set(true);
    this.mfa.status().subscribe({
      next: (status) => {
        this.status.set(status);
        this.busy.set(false);
      },
      error: () =>
        this.fail('Status keamanan belum dapat dimuat. Masuk kembali jika sesi berakhir.'),
    });
  }

  startSetup(): void {
    if (this.busy() || !this.status() || this.passwordForm.invalid) {
      this.passwordForm.markAllAsTouched();
      return;
    }
    this.begin();
    this.mfa.setup(this.passwordForm.getRawValue().password).subscribe({
      next: (setup) => {
        this.setup.set(setup);
        this.passwordForm.reset();
        this.busy.set(false);
      },
      error: () => this.fail('Konfirmasi password gagal atau layanan belum tersedia.'),
    });
  }

  confirm(): void {
    if (this.busy() || this.confirmForm.invalid || !this.setup()) {
      this.confirmForm.markAllAsTouched();
      return;
    }
    this.begin();
    this.mfa.confirm(this.confirmForm.getRawValue().code).subscribe({
      next: (result) => {
        this.setup.set(null);
        this.confirmForm.reset();
        this.accept(result);
      },
      error: () => {
        this.confirmForm.reset();
        this.fail('Kode tidak valid, sudah dipakai, atau pendaftaran kedaluwarsa.');
      },
    });
  }

  change(): void {
    if (this.busy() || this.changeForm.invalid || !this.action()) {
      this.changeForm.markAllAsTouched();
      return;
    }
    this.begin();
    const value = this.changeForm.getRawValue();
    this.mfa.change(value.password, value.code, this.action() === 'disable').subscribe({
      next: (result) => {
        this.changeForm.reset();
        this.action.set(null);
        this.accept(result);
      },
      error: () => {
        this.changeForm.controls.code.reset();
        this.fail('Konfirmasi gagal. Periksa password dan gunakan kode yang belum dipakai.');
      },
    });
  }

  changePassword(): void {
    if (this.busy() || this.newPasswordForm.invalid) {
      this.newPasswordForm.markAllAsTouched();
      return;
    }
    this.begin();
    const value = this.newPasswordForm.getRawValue();
    this.session.changePassword(value.currentPassword, value.newPassword).subscribe({
      next: () => {
        this.newPasswordForm.reset();
        this.busy.set(false);
        this.message.set('Password berhasil diganti. Sesi di perangkat lain sudah dikeluarkan.');
      },
      error: (error: { status?: number; error?: { message?: string } }) => {
        this.newPasswordForm.controls.currentPassword.reset();
        this.fail(
          error.status === 400 && error.error?.message
            ? error.error.message
            : 'Password belum dapat diganti. Coba lagi beberapa saat lagi.',
        );
      },
    });
  }

  acknowledgeCodes(): void {
    this.codesSaved.set(true);
    this.recoveryCodes.set([]);
  }

  downloadCodes(): void {
    const blob = new Blob([this.recoveryCodes().join('\n') + '\n'], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'imani-marketplace-recovery-codes.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  canLeave(): boolean {
    return (
      !this.recoveryCodes().length ||
      this.codesSaved() ||
      window.confirm('Kode pemulihan belum disimpan. Tetap keluar dari halaman?')
    );
  }

  @HostListener('window:beforeunload', ['$event'])
  beforeUnload(event: BeforeUnloadEvent): void {
    if (this.recoveryCodes().length && !this.codesSaved()) event.preventDefault();
  }

  private begin(): void {
    this.busy.set(true);
    this.error.set(null);
    this.message.set(null);
  }
  private fail(message: string): void {
    this.busy.set(false);
    this.error.set(message);
  }
  private accept(result: MfaChange): void {
    if (result.user) this.session.updateSecurityUser(result.user);
    this.status.update((previous) => ({
      enabled: result.enabled,
      required: previous?.required || false,
      recoveryCodesRemaining: result.recoveryCodes?.length || 0,
    }));
    this.recoveryCodes.set(result.recoveryCodes || []);
    this.codesSaved.set(false);
    this.message.set(
      result.enabled ? 'Autentikasi dua langkah aktif.' : 'Autentikasi dua langkah dinonaktifkan.',
    );
    this.busy.set(false);
  }
}

function samePassword(group: AbstractControl): ValidationErrors | null {
  const newPassword = group.get('newPassword')?.value;
  const confirmPassword = group.get('confirmPassword')?.value;
  return confirmPassword && newPassword !== confirmPassword ? { passwordMismatch: true } : null;
}
