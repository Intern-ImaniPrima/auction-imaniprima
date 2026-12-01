import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { ApiClientService } from '../../core/api-client.service';
import {
  AuthApiService,
  EmailVerificationResult,
  PasswordResetResult,
} from '../../core/auth-api.service';
import { User } from '../../core/models';
import { SessionService, SessionMode } from '../../core/session.service';
import { AccountAccessPage } from './account-access-page';
import { rememberAuthReturnUrl } from '../../core/auth-return-url';

const USER: User = {
  id: 'buyer-auth-1',
  name: 'Buyer Auth',
  email: 'buyer.auth@imaniprima.local',
  emailVerifiedAt: null,
  verificationStatus: 'UNVERIFIED',
  status: 'ACTIVE',
  roles: ['BUYER'],
};

interface SetupOptions {
  operation: 'forgot-password' | 'reset-password' | 'email-verification';
  token?: string;
  mode?: SessionMode;
}

async function setup(options: SetupOptions): Promise<{
  component: AccountAccessPage;
  fixture: ComponentFixture<AccountAccessPage>;
  authApi: {
    [
      K in
        'requestEmailVerification' | 'confirmEmailVerification' | 'forgotPassword' | 'resetPassword'
    ]: jest.Mock<AuthApiService[K]>;
  };
  session: {
    mode: ReturnType<typeof signal<SessionMode>>;
    user: ReturnType<typeof signal<User>>;
    isActiveSession: jest.Mock;
    homeRoute: jest.Mock;
    refreshCurrentUser: jest.Mock;
    logout: jest.Mock;
    clearLocalSession: jest.Mock;
  };
  router: Router;
}> {
  const mode = signal<SessionMode>(options.mode || 'guest');
  const user = signal<User>(USER);
  const queryParamMap = convertToParamMap(options.token ? { token: options.token } : {});
  const authApi = {
    requestEmailVerification: jest.fn<AuthApiService['requestEmailVerification']>(),
    confirmEmailVerification: jest.fn<AuthApiService['confirmEmailVerification']>(),
    forgotPassword: jest.fn<AuthApiService['forgotPassword']>(),
    resetPassword: jest.fn<AuthApiService['resetPassword']>(),
  };
  const api = {
    apiStatus: signal<'unknown' | 'online' | 'offline'>('online'),
    checkHealth: jest.fn().mockName('checkHealth'),
  };
  const session = {
    mode,
    user,
    isActiveSession: jest
      .fn()
      .mockName('isActiveSession')
      .mockImplementation(() => mode() !== 'guest'),
    homeRoute: jest.fn().mockName('homeRoute').mockReturnValue('/rentals'),
    refreshCurrentUser: jest.fn().mockName('refreshCurrentUser').mockReturnValue(of(USER)),
    clearLocalSession: jest.fn().mockImplementation(() => mode.set('guest')),
    logout: jest
      .fn()
      .mockName('logout')
      .mockImplementation(() => {
        mode.set('guest');
        return of(undefined);
      }),
  };

  await TestBed.configureTestingModule({
    imports: [AccountAccessPage],
    providers: [
      provideRouter([]),
      { provide: ApiClientService, useValue: api },
      { provide: AuthApiService, useValue: authApi },
      { provide: SessionService, useValue: session },
      {
        provide: ActivatedRoute,
        useValue: {
          data: of({ operation: options.operation }),
          queryParamMap: of(queryParamMap),
          snapshot: {
            data: { operation: options.operation },
            queryParamMap,
          },
        },
      },
    ],
  }).compileComponents();

  const fixture = TestBed.createComponent(AccountAccessPage);
  const component = fixture.componentInstance;
  fixture.detectChanges();

  return {
    component,
    fixture,
    authApi,
    session,
    router: TestBed.inject(Router),
  };
}

describe('AccountAccessPage', () => {
  afterEach(() => {
    localStorage.clear();
    TestBed.resetTestingModule();
  });
  it('restores booking query parameters as a URL tree, not as an encoded listing ID', async () => {
    const target = '/rentals/123?start=2099-10-01T09:00&quantity=2';
    rememberAuthReturnUrl(USER.id, target);
    const { component } = await setup({ operation: 'email-verification', mode: 'api' });
    expect(component.backRoute().toString()).toBe(target);
    expect(component.backRoute().toString()).not.toContain('%3Fstart');
  });
  it('preserves continuation at login without authenticating a guest from a verification token', async () => {
    rememberAuthReturnUrl(USER.id, '/rentals/123?quantity=2');
    const { component } = await setup({
      operation: 'email-verification',
      mode: 'guest',
      token: 'test-token',
    });
    expect(component.backRoute().toString()).toBe(
      '/auth?returnUrl=%2Frentals%2F123%3Fquantity%3D2',
    );
  });

  for (const password of ['Abcd1!?', 'abcdefgh', 'abcdef12', 'abcdef!?', 'abcdef1 ']) {
    it(`rejects a reset before the API call for ${JSON.stringify(password)}`, async () => {
      const { component, fixture, authApi } = await setup({
        operation: 'reset-password',
        token: 't'.repeat(64),
      });
      component.passwordForm.setValue({ password, confirmPassword: password });
      component.submitResetPassword();
      fixture.detectChanges();
      expect(authApi.resetPassword).not.toHaveBeenCalled();
      expect(fixture.nativeElement.textContent).toContain('Password Anda harus mengandung:');
      expect(fixture.nativeElement.textContent).not.toMatch(/72|maksimal|byte/);
      expect(
        fixture.nativeElement.querySelectorAll('app-password-requirements [data-met="false"]')
          .length,
      ).toBeGreaterThan(0);
    });
  }

  it('updates the reset checklist while typing before blur or submission', async () => {
    const { component, fixture, authApi } = await setup({
      operation: 'reset-password',
      token: 't'.repeat(64),
    });
    const input = fixture.nativeElement.querySelector('#new-password') as HTMLInputElement;
    input.value = 'Abcd12!?';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(component.passwordForm.controls.password.touched).toBe(false);
    expect(
      fixture.nativeElement.querySelectorAll('app-password-requirements [data-met="true"]'),
    ).toHaveLength(3);
    expect(input.getAttribute('aria-describedby')).toBe('new-password-requirements');
    expect(authApi.resetPassword).not.toHaveBeenCalled();
  });

  it('resets with exactly eight characters, a digit and a symbol', async () => {
    const token = 't'.repeat(64);
    const { component, authApi } = await setup({ operation: 'reset-password', token });
    authApi.resetPassword.mockReturnValue(of({ reset: true }));
    component.passwordForm.setValue({ password: 'Abcd12!?', confirmPassword: 'Abcd12!?' });
    component.submitResetPassword();
    expect(authApi.resetPassword).toHaveBeenCalledWith(token, 'Abcd12!?');
    expect(component.completed()).toBe(true);
  });

  it('hides the technical boundary while rejecting an oversized reset password', async () => {
    const { component, fixture, authApi } = await setup({
      operation: 'reset-password',
      token: 't'.repeat(64),
    });
    const password = 'a'.repeat(71) + '1!';
    component.passwordForm.setValue({ password, confirmPassword: password });
    component.submitResetPassword();
    fixture.detectChanges();
    expect(authApi.resetPassword).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain(
      'Password tidak dapat digunakan. Gunakan password lain.',
    );
    expect(fixture.nativeElement.textContent).not.toMatch(/72|maksimal|byte/);
  });

  it('shows the Imani Prima identity on the guest recovery layout', async () => {
    const { fixture } = await setup({ operation: 'forgot-password' });
    const element = fixture.nativeElement as HTMLElement;
    const logo = element.querySelector<HTMLImageElement>('.brand-lockup img');
    const photo = element.querySelector<HTMLImageElement>('.brand-photo');

    expect(logo?.getAttribute('src')).toBe('/images/brand/imani-prima-logo.png');
    expect(photo?.getAttribute('src')).toBe('/images/marketplace/courier-service.jpg');
    expect(element.querySelector('h1')?.textContent).toContain('Pulihkan akun');
  });

  it('lets the user reveal each reset password field independently', async () => {
    const { component, fixture } = await setup({
      operation: 'reset-password',
      token: 't'.repeat(64),
    });
    const element = fixture.nativeElement as HTMLElement;
    const passwordInput = element.querySelector<HTMLInputElement>('#new-password');
    const confirmationInput = element.querySelector<HTMLInputElement>('#confirm-password');

    expect(passwordInput?.type).toBe('password');
    expect(confirmationInput?.type).toBe('password');

    element.querySelector<HTMLButtonElement>('[aria-label="Tampilkan password baru"]')?.click();
    fixture.detectChanges();

    expect(component.passwordVisible()).toBe(true);
    expect(passwordInput?.type).toBe('text');
    expect(confirmationInput?.type).toBe('password');
  });

  it('requests a password reset and exposes the development link returned by the backend', async () => {
    const { component, authApi, router } = await setup({ operation: 'forgot-password' });
    const resetToken = 'r'.repeat(64);
    authApi.forgotPassword.mockReturnValue(
      of({
        sent: true,
        expiresAt: '2026-07-29T08:00:00.000Z',
        devPreview: {
          token: resetToken,
          expiresAt: '2026-07-29T08:00:00.000Z',
        },
      }),
    );
    component.emailForm.setValue({ email: 'Buyer.Auth@ImaniPrima.Local' });

    component.submitForgotPassword();

    expect(authApi.forgotPassword).toHaveBeenCalledTimes(1);
    expect(authApi.forgotPassword).toHaveBeenCalledWith('buyer.auth@imaniprima.local');
    expect(component.completed()).toBe(true);
    expect(router.serializeUrl(component.devActionUrl()!)).toBe(
      router.serializeUrl(
        router.createUrlTree(['/auth/reset-password'], {
          queryParams: { token: resetToken },
        }),
      ),
    );
  });

  it('does not expose a development link when the generic delivery has no preview', async () => {
    const { component, authApi } = await setup({ operation: 'forgot-password' });
    authApi.forgotPassword.mockReturnValue(of({ sent: true }));
    component.emailForm.setValue({ email: USER.email });

    component.submitForgotPassword();

    expect(component.completed()).toBe(true);
    expect(component.devActionUrl()).toBeNull();
    expect(component.successMessage()).toContain('Jika email terdaftar');
  });

  it('rejects mismatched passwords before calling the reset API', async () => {
    const token = 't'.repeat(64);
    const { component, authApi } = await setup({
      operation: 'reset-password',
      token,
    });
    component.passwordForm.setValue({
      password: 'password-baru-aman1',
      confirmPassword: 'password-berbeda',
    });

    component.submitResetPassword();

    expect(component.passwordsDoNotMatch()).toBe(true);
    expect(authApi.resetPassword).not.toHaveBeenCalled();
  });

  it('resets the password using the token from the route', async () => {
    const token = 't'.repeat(64);
    const { component, authApi } = await setup({
      operation: 'reset-password',
      token,
    });
    authApi.resetPassword.mockReturnValue(of({ reset: true } satisfies PasswordResetResult));
    component.passwordForm.setValue({
      password: 'password-baru-aman1',
      confirmPassword: 'password-baru-aman1',
    });

    component.submitResetPassword();

    expect(authApi.resetPassword).toHaveBeenCalledTimes(1);
    expect(authApi.resetPassword).toHaveBeenCalledWith(token, 'password-baru-aman1');
    expect(component.completed()).toBe(true);
  });

  it('clears an active session after resetting its password', async () => {
    const token = 't'.repeat(64);
    const { component, authApi, session } = await setup({
      operation: 'reset-password',
      token,
      mode: 'api',
    });
    authApi.resetPassword.mockReturnValue(of({ reset: true } satisfies PasswordResetResult));
    component.passwordForm.setValue({
      password: 'password-baru-aman1',
      confirmPassword: 'password-baru-aman1',
    });

    component.submitResetPassword();

    expect(session.logout).toHaveBeenCalledTimes(1);
    expect(session.mode()).toBe('guest');
    expect(component.completed()).toBe(true);
  });

  for (const status of [401, 503]) {
    it(`completes a confirmed password reset even when logout returns ${status}`, async () => {
      const { component, authApi, session } = await setup({
        operation: 'reset-password',
        token: 't'.repeat(64),
        mode: 'api',
      });
      authApi.resetPassword.mockReturnValue(of({ reset: true }));
      session.logout.mockReturnValue(
        throwError(() => ({ status, error: { message: 'private-logout-detail' } })),
      );
      component.passwordForm.setValue({
        password: 'public-reset-passphrase1!',
        confirmPassword: 'public-reset-passphrase1!',
      });
      component.submitResetPassword();
      expect(authApi.resetPassword).toHaveBeenCalledTimes(1);
      expect(session.logout).toHaveBeenCalledTimes(1);
      expect(session.clearLocalSession).toHaveBeenCalledTimes(1);
      expect(session.mode()).toBe('guest');
      expect(component.completed()).toBe(true);
      expect(component.busy()).toBe(false);
      expect(component.passwordForm.getRawValue()).toEqual({ password: '', confirmPassword: '' });
      expect(component.successMessage()).toContain('Password berhasil diperbarui');
      expect(component.error()).toContain('Sesi lokal telah ditutup');
      expect(component.error()).not.toContain('private-logout-detail');
    });
  }

  it('does not clear the session or report success when password reset itself fails', async () => {
    const { component, authApi, session } = await setup({
      operation: 'reset-password',
      token: 't'.repeat(64),
      mode: 'api',
    });
    authApi.resetPassword.mockReturnValue(throwError(() => ({ status: 400 })));
    component.passwordForm.setValue({
      password: 'public-reset-passphrase1!',
      confirmPassword: 'public-reset-passphrase1!',
    });
    component.submitResetPassword();
    expect(session.logout).not.toHaveBeenCalled();
    expect(session.clearLocalSession).not.toHaveBeenCalled();
    expect(session.mode()).toBe('api');
    expect(component.completed()).toBe(false);
    expect(component.busy()).toBe(false);
    expect(component.error()).toContain('Tautan reset tidak valid');
  });

  it('confirms email and refreshes an active API session', async () => {
    const token = 'e'.repeat(64);
    const verifiedUser = {
      ...USER,
      emailVerifiedAt: '2026-07-29T07:00:00.000Z',
    };
    const { component, authApi, session } = await setup({
      operation: 'email-verification',
      token,
      mode: 'api',
    });
    authApi.confirmEmailVerification.mockReturnValue(
      of({
        verified: true,
        user: verifiedUser,
      } satisfies EmailVerificationResult),
    );
    session.refreshCurrentUser.mockReturnValue(of(verifiedUser));

    component.confirmEmail();

    expect(authApi.confirmEmailVerification).toHaveBeenCalledTimes(1);
    expect(authApi.confirmEmailVerification).toHaveBeenCalledWith(token);
    expect(session.refreshCurrentUser).toHaveBeenCalledTimes(1);
    expect(component.completed()).toBe(true);
  });
});
