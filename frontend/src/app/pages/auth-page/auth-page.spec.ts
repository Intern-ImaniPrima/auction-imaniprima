import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { ApiClientService } from '../../core/api-client.service';
import { AuthData } from '../../core/models';
import { SessionService } from '../../core/session.service';
import { AuthPage } from './auth-page';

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
  let fixture: ComponentFixture<AuthPage>;
  let component: AuthPage;
  let session: jasmine.SpyObj<SessionService>;
  let router: Router;

  beforeEach(async () => {
    session = jasmine.createSpyObj<SessionService>('SessionService', [
      'login',
      'register',
      'homeRoute',
    ]);
    session.login.and.returnValue(of(AUTH_DATA));
    session.register.and.returnValue(of(AUTH_DATA));
    session.homeRoute.and.returnValue('/rentals');

    await TestBed.configureTestingModule({
      imports: [AuthPage],
      providers: [
        provideRouter([]),
        {
          provide: ApiClientService,
          useValue: {
            apiStatus: signal<'unknown' | 'online' | 'offline'>('online'),
            checkHealth: jasmine.createSpy('checkHealth'),
          },
        },
        { provide: SessionService, useValue: session },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AuthPage);
    component = fixture.componentInstance;
    router = TestBed.inject(Router);
    spyOn(router, 'navigateByUrl').and.resolveTo(true);
    fixture.detectChanges();
  });

  it('uses the Imani Prima brand assets instead of a placeholder mark', () => {
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('.brand-lockup img')?.getAttribute('src')).toBe(
      '/images/brand/imani-prima-logo.png',
    );
    expect(element.querySelector('.brand-photo')?.getAttribute('src')).toBe(
      '/images/marketplace/courier-service.jpg',
    );
    expect(element.querySelector('.brand-mark')).toBeNull();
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
    expect(fixture.nativeElement.textContent).toContain('Password minimal 8 karakter.');
  });

  it('returns an existing user to the home route after login', () => {
    component.loginForm.setValue({
      email: AUTH_DATA.user.email,
      password: 'password-buyer',
    });

    component.login();

    expect(session.login).toHaveBeenCalledOnceWith(AUTH_DATA.user.email, 'password-buyer');
    expect(router.navigateByUrl).toHaveBeenCalledOnceWith('/rentals');
  });

  it('sends a newly registered user to email verification', () => {
    component.registerForm.setValue({
      name: 'Buyer Baru',
      email: 'buyer.baru@imaniprima.local',
      password: 'password-baru',
      role: 'BUYER',
    });

    component.register();

    expect(session.register).toHaveBeenCalledOnceWith(
      'Buyer Baru',
      'buyer.baru@imaniprima.local',
      'password-baru',
      'BUYER',
    );
    expect(router.navigateByUrl).toHaveBeenCalledOnceWith('/account/email-verification');
  });
});
