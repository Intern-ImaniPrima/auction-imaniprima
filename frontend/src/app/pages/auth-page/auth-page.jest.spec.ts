import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { ApiClientService } from '../../core/api-client.service';
import { AuthApiService } from '../../core/auth-api.service';
import { AuthData } from '../../core/models';
import { SessionService } from '../../core/session.service';
import { AuthPage, retryAfterCopy } from './auth-page';
import { savedAuthReturnUrl } from '../../core/auth-return-url';

const AUTH_DATA = {
  user: {
    id: 'buyer-auth-1',
    name: 'Buyer Auth',
    email: 'buyer.auth@imaniprima.local',
    emailVerifiedAt: null,
    verificationStatus: 'UNVERIFIED',
    status: 'ACTIVE',
    roles: ['BUYER'],
  },
  tokens: {
    accessToken: 'access-token',
    refreshToken: 'refresh-token',
    tokenType: 'Bearer',
  },
} satisfies AuthData;

describe('AuthPage', () => {
  afterEach(() => {
    localStorage.clear();
    TestBed.resetTestingModule();
  });
  let fixture: ComponentFixture<AuthPage>;
  let component: AuthPage;
  let session: { [K in 'login' | 'register' | 'homeRoute']: jest.Mock<SessionService[K]> };
  let router: Router;

  beforeEach(async () => {
    session = {
      login: jest.fn<SessionService['login']>(),
      register: jest.fn<SessionService['register']>(),
      homeRoute: jest.fn<SessionService['homeRoute']>(),
    };
    session.login.mockReturnValue(of(AUTH_DATA));
    session.register.mockReturnValue(of(AUTH_DATA));
    session.homeRoute.mockReturnValue('/rentals');

    await TestBed.configureTestingModule({
      imports: [AuthPage],
      providers: [
        provideRouter([]),
        {
          provide: ApiClientService,
          useValue: {
            apiStatus: signal<'unknown' | 'online' | 'offline'>('online'),
            checkHealth: jest.fn().mockName('checkHealth'),
          },
        },
        { provide: SessionService, useValue: session },
        {
          provide: AuthApiService,
          useValue: { requestEmailVerification: jest.fn().mockReturnValue(of({ sent: true })) },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AuthPage);
    component = fixture.componentInstance;
    router = TestBed.inject(Router);
    jest.spyOn(router, 'navigateByUrl').mockReset().mockResolvedValue(true);
    fixture.detectChanges();
  });

  it('uses the Imani Prima brand assets instead of a placeholder mark', () => {
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('.brand-lockup img')?.getAttribute('src')).toBe(
      '/images/brand/imani-prima-logo.png',
    );
    expect(element.querySelector('.brand-photo')?.getAttribute('src')).toBe(
      '/images/brand/maritime-port-markus-spiske.jpg',
    );
    expect(element.querySelector('.brand-photo')?.getAttribute('alt')).toBe(
      'Kapal kontainer bersandar di terminal pelabuhan',
    );
    expect(element.querySelector('.brand-mark')).toBeNull();
  });

  for (const rejected of [false, true]) {
    it(`reports navigation ${rejected ? 'rejection' : 'cancellation'} after a successful login`, async () => {
      (router.navigateByUrl as jest.MockedFunction<typeof router.navigateByUrl>).mockImplementation(
        () =>
          rejected ? Promise.reject(new Error('private-route-details')) : Promise.resolve(false),
      );
      component.loginForm.setValue({
        email: AUTH_DATA.user.email,
        password: 'password-buyer',
        mfaCode: '',
      });
      component.login();
      await Promise.resolve();
      expect(session.login).toHaveBeenCalledTimes(1);
      expect(component.busy()).toBe(false);
      expect(component.error()).toContain('Anda sudah masuk');
      expect(component.error()).not.toContain('private-route-details');
    });
  }

  it('distinguishes a created account from failed navigation to verification', async () => {
    (router.navigateByUrl as jest.MockedFunction<typeof router.navigateByUrl>).mockRejectedValue(
      new Error('private-route-details'),
    );
    component.registerForm.setValue({
      name: 'Test account',
      email: AUTH_DATA.user.email,
      password: 'safe-test-password-2026',
      role: 'BUYER',
    });
    component.register();
    await Promise.resolve();
    expect(session.register).toHaveBeenCalledTimes(1);
    expect(component.busy()).toBe(false);
    expect(component.error()).toContain('Akun sudah dibuat');
  });

  it('shows a generic Indonesian rejection without exposing account lockout details', () => {
    session.login.mockReturnValue(
      throwError(() => ({ status: 401, error: { message: 'Internal account detail' } })),
    );
    component.loginForm.setValue({
      email: AUTH_DATA.user.email,
      password: 'testing-password',
      mfaCode: '',
    });
    component.login();
    expect(component.error()).toContain('Tidak dapat masuk.');
    expect(component.error()).not.toContain('Internal account detail');
    expect(component.busy()).toBe(false);
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('explains rate limits without immediately retrying the login', () => {
    session.login.mockReturnValue(throwError(() => ({ status: 429 })));
    component.loginForm.setValue({
      email: AUTH_DATA.user.email,
      password: 'testing-password',
      mfaCode: '',
    });
    component.login();
    expect(component.error()).toContain('Terlalu banyak percobaan.');
    expect(session.login).toHaveBeenCalledTimes(1);
    expect(component.busy()).toBe(false);
  });

  it('lets the user reveal and hide the login password', () => {
    const element = fixture.nativeElement as HTMLElement;
    const password = element.querySelector('#login-password') as HTMLInputElement;
    const toggle = element.querySelector('.password-toggle') as HTMLButtonElement;

    expect(password.type).toBe('password');
    expect(toggle.getAttribute('aria-label')).toBe('Tampilkan kata sandi');

    toggle.click();
    fixture.detectChanges();

    expect(password.type).toBe('text');
    expect(toggle.getAttribute('aria-label')).toBe('Sembunyikan kata sandi');
  });

  it('shows registration validation feedback before submitting incomplete data', () => {
    component.show('register');
    fixture.detectChanges();

    component.register();
    fixture.detectChanges();

    expect(session.register).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain(
      'Nama harus terdiri dari 2 sampai 120 karakter.',
    );
    expect(fixture.nativeElement.textContent).toContain('Masukkan alamat email yang valid.');
    expect(fixture.nativeElement.textContent).toContain('Password Anda harus mengandung:');
  });

  it('returns an existing user to the home route after login', () => {
    component.loginForm.setValue({
      email: AUTH_DATA.user.email,
      password: 'password-buyer',
      mfaCode: '',
    });

    component.login();

    expect(session.login).toHaveBeenCalledTimes(1);
    expect(session.login).toHaveBeenCalledWith(AUTH_DATA.user.email, 'password-buyer', undefined);
    expect(router.navigateByUrl).toHaveBeenCalledTimes(1);
    expect(router.navigateByUrl).toHaveBeenCalledWith('/rentals');
  });

  it('asks for MFA without navigating or storing a completed session', () => {
    session.login.mockReturnValue(of({ mfaRequired: true }));
    component.loginForm.setValue({
      email: AUTH_DATA.user.email,
      password: 'password-buyer',
      mfaCode: '',
    });
    component.login();
    fixture.detectChanges();
    expect(component.mfaRequired()).toBe(true);
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('#login-mfa-code')).not.toBeNull();
    component.login();
    expect(session.login).toHaveBeenCalledTimes(1);
    session.login.mockReturnValue(of(AUTH_DATA));
    component.loginForm.controls.mfaCode.setValue('123456');
    component.login();
    expect(session.login).toHaveBeenCalledWith(AUTH_DATA.user.email, 'password-buyer', '123456');
    expect(router.navigateByUrl).toHaveBeenCalledWith('/rentals');
    expect(component.loginForm.controls.password.value).toBe('');
  });

  it('sends a newly registered user to email verification', () => {
    component.registerForm.setValue({
      name: 'Buyer Baru',
      email: 'buyer.baru@imaniprima.local',
      password: 'password-baru-aman1',
      role: 'BUYER',
    });

    component.register();

    expect(session.register).toHaveBeenCalledTimes(1);
    expect(session.register).toHaveBeenCalledWith(
      'Buyer Baru',
      'buyer.baru@imaniprima.local',
      'password-baru-aman1',
      'BUYER',
    );
    expect(router.navigateByUrl).toHaveBeenCalledTimes(1);
    expect(router.navigateByUrl).toHaveBeenCalledWith('/account/email-verification', {
      state: { verificationRequested: true },
    });
    expect(TestBed.inject(AuthApiService).requestEmailVerification).toHaveBeenCalledWith(
      AUTH_DATA.user.email,
    );
  });

  it('keeps the booking continuation and sends the user to retry when email delivery fails', () => {
    const target = '/rentals/123?start=2099-10-01T09:00&quantity=2';
    jest
      .spyOn(TestBed.inject(ActivatedRoute).snapshot.queryParamMap, 'get')
      .mockImplementation((key) => (key === 'returnUrl' ? target : null));
    (
      TestBed.inject(AuthApiService).requestEmailVerification as jest.MockedFunction<
        AuthApiService['requestEmailVerification']
      >
    ).mockReturnValue(throwError(() => new Error('mail unavailable')));
    component.registerForm.setValue({
      name: 'Buyer acara',
      email: AUTH_DATA.user.email,
      password: 'Password-acara-123!',
      role: 'BUYER',
    });
    component.register();
    expect(savedAuthReturnUrl(AUTH_DATA.user.id)).toBe(target);
    expect(router.navigateByUrl).toHaveBeenCalledWith(
      `/account/email-verification?returnUrl=${encodeURIComponent(target)}`,
      { state: { verificationRequested: false } },
    );
    expect(component.busy()).toBe(false);
    expect(component.registerForm.controls.password.value).toBe('');
  });

  for (const password of ['Abcd1!?', 'abcdefgh', 'abcdef12', 'abcdef!?', 'abcdef1 ']) {
    it(`blocks registration before the API call for ${JSON.stringify(password)}`, () => {
      component.show('register');
      component.registerForm.setValue({
        name: 'Buyer Test',
        email: AUTH_DATA.user.email,
        password,
        role: 'BUYER',
      });
      component.register();
      fixture.detectChanges();
      expect(session.register).not.toHaveBeenCalled();
      expect(fixture.nativeElement.textContent).toContain('Password Anda harus mengandung:');
      expect(fixture.nativeElement.textContent).not.toMatch(/72|maksimal|byte/);
      expect(
        fixture.nativeElement.querySelectorAll('app-password-requirements [data-met="false"]')
          .length,
      ).toBeGreaterThan(0);
    });
  }

  it('updates checklist statuses while typing without needing blur or submit', () => {
    component.show('register');
    fixture.detectChanges();
    const input = fixture.nativeElement.querySelector('#register-password') as HTMLInputElement;
    input.value = 'Abcd12!?';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(component.registerForm.controls.password.touched).toBe(false);
    expect(
      fixture.nativeElement.querySelectorAll('app-password-requirements [data-met="true"]'),
    ).toHaveLength(3);
    expect(input.getAttribute('aria-describedby')).toBe('register-password-requirements');
    expect(session.register).not.toHaveBeenCalled();
  });

  it('accepts exactly eight characters with a digit and a symbol for a new account', () => {
    component.registerForm.setValue({
      name: 'Buyer Test',
      email: AUTH_DATA.user.email,
      password: 'Abcd12!?',
      role: 'BUYER',
    });
    component.register();
    expect(session.register).toHaveBeenCalledWith(
      'Buyer Test',
      AUTH_DATA.user.email,
      'Abcd12!?',
      'BUYER',
    );
  });

  it('keeps the technical input guard without exposing its limit in the UI', () => {
    component.show('register');
    component.registerForm.setValue({
      name: 'Buyer Test',
      email: AUTH_DATA.user.email,
      password: 'a'.repeat(71) + '1!',
      role: 'BUYER',
    });
    component.register();
    fixture.detectChanges();
    expect(session.register).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain(
      'Password tidak dapat digunakan. Gunakan password lain.',
    );
    expect(fixture.nativeElement.textContent).not.toMatch(/72|maksimal|byte/);
  });
});

describe('retryAfterCopy', () => {
  it('turns the limiter wait into plain minutes', () => {
    expect(retryAfterCopy(227)).toBe('Coba lagi dalam sekitar 4 menit.');
    expect(retryAfterCopy(30)).toBe('Coba lagi dalam kurang dari satu menit.');
    expect(retryAfterCopy(undefined)).toBe('Tunggu beberapa saat sebelum mencoba kembali.');
  });
});
