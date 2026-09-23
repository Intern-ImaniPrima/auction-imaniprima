import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { ApiClientService } from '../../core/api-client.service';
import {
  AuthApiService,
  EmailVerificationResult,
  PasswordResetResult,
} from '../../core/auth-api.service';
import { User } from '../../core/models';
import { SessionService, SessionMode } from '../../core/session.service';
import { AccountAccessPage } from './account-access-page';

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
  authApi: jasmine.SpyObj<AuthApiService>;
  session: {
    mode: ReturnType<typeof signal<SessionMode>>;
    user: ReturnType<typeof signal<User>>;
    isActiveSession: jasmine.Spy;
    homeRoute: jasmine.Spy;
    refreshCurrentUser: jasmine.Spy;
    logout: jasmine.Spy;
  };
  router: Router;
}> {
  const mode = signal<SessionMode>(options.mode || 'guest');
  const user = signal<User>(USER);
  const queryParamMap = convertToParamMap(options.token ? { token: options.token } : {});
  const authApi = jasmine.createSpyObj<AuthApiService>('AuthApiService', [
    'requestEmailVerification',
    'confirmEmailVerification',
    'forgotPassword',
    'resetPassword',
  ]);
  const api = {
    apiStatus: signal<'unknown' | 'online' | 'offline'>('online'),
    checkHealth: jasmine.createSpy('checkHealth'),
  };
  const session = {
    mode,
    user,
    isActiveSession: jasmine.createSpy('isActiveSession').and.callFake(() => mode() !== 'guest'),
    homeRoute: jasmine.createSpy('homeRoute').and.returnValue('/rentals'),
    refreshCurrentUser: jasmine.createSpy('refreshCurrentUser').and.returnValue(of(USER)),
    logout: jasmine.createSpy('logout').and.callFake(() => {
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
    TestBed.resetTestingModule();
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

    expect(component.passwordVisible()).toBeTrue();
    expect(passwordInput?.type).toBe('text');
    expect(confirmationInput?.type).toBe('password');
  });

  it('requests a password reset and exposes the development link returned by the backend', async () => {
    const { component, authApi, router } = await setup({ operation: 'forgot-password' });
    const resetToken = 'r'.repeat(64);
    authApi.forgotPassword.and.returnValue(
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

    expect(authApi.forgotPassword).toHaveBeenCalledOnceWith('buyer.auth@imaniprima.local');
    expect(component.completed()).toBeTrue();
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
    authApi.forgotPassword.and.returnValue(of({ sent: true }));
    component.emailForm.setValue({ email: USER.email });

    component.submitForgotPassword();

    expect(component.completed()).toBeTrue();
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
      password: 'password-baru',
      confirmPassword: 'password-berbeda',
    });

    component.submitResetPassword();

    expect(component.passwordsDoNotMatch()).toBeTrue();
    expect(authApi.resetPassword).not.toHaveBeenCalled();
  });

  it('resets the password using the token from the route', async () => {
    const token = 't'.repeat(64);
    const { component, authApi } = await setup({
      operation: 'reset-password',
      token,
    });
    authApi.resetPassword.and.returnValue(of({ reset: true } satisfies PasswordResetResult));
    component.passwordForm.setValue({
      password: 'password-baru',
      confirmPassword: 'password-baru',
    });

    component.submitResetPassword();

    expect(authApi.resetPassword).toHaveBeenCalledOnceWith(token, 'password-baru');
    expect(component.completed()).toBeTrue();
  });

  it('clears an active session after resetting its password', async () => {
    const token = 't'.repeat(64);
    const { component, authApi, session } = await setup({
      operation: 'reset-password',
      token,
      mode: 'api',
    });
    authApi.resetPassword.and.returnValue(of({ reset: true } satisfies PasswordResetResult));
    component.passwordForm.setValue({
      password: 'password-baru',
      confirmPassword: 'password-baru',
    });

    component.submitResetPassword();

    expect(session.logout).toHaveBeenCalledTimes(1);
    expect(session.mode()).toBe('guest');
    expect(component.completed()).toBeTrue();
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
    authApi.confirmEmailVerification.and.returnValue(
      of({
        verified: true,
        user: verifiedUser,
      } satisfies EmailVerificationResult),
    );
    session.refreshCurrentUser.and.returnValue(of(verifiedUser));

    component.confirmEmail();

    expect(authApi.confirmEmailVerification).toHaveBeenCalledOnceWith(token);
    expect(session.refreshCurrentUser).toHaveBeenCalledTimes(1);
    expect(component.completed()).toBeTrue();
  });
});
