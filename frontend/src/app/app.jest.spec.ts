import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { App } from './app';
import { SessionService } from './core/session.service';
import { ApiClientService } from './core/api-client.service';
import { environment } from '../environments/environment';

describe('App', () => {
  beforeEach(async () => {
    localStorage.removeItem('auction_access_token');
    localStorage.removeItem('auction_refresh_token');
    localStorage.removeItem('auction_session_mode');
    localStorage.removeItem('auction_session_user');

    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
  });

  for (const role of ['BUYER', 'VENDOR', 'ADMIN'] as const) {
    for (const path of ['reset-password', 'verify-email']) {
      it(`keeps the public ${path} outlet stable when a ${role} session ends`, () => {
        const router = TestBed.inject(Router);
        jest.spyOn(router, 'url', 'get').mockReturnValue(`/auth/${path}?token=public-fixture`);
        const fixture = TestBed.createComponent(App);
        const session = TestBed.inject(SessionService);
        session.useDemo(role);
        fixture.detectChanges();
        const shell = fixture.nativeElement.querySelector('.guest-shell');
        const outlet = fixture.nativeElement.querySelector('router-outlet');
        expect(shell).not.toBeNull();
        expect(fixture.nativeElement.querySelectorAll('router-outlet')).toHaveLength(1);
        expect(session.mode()).toBe('demo');
        session.clearLocalSession();
        fixture.detectChanges();
        expect(session.mode()).toBe('guest');
        expect(fixture.nativeElement.querySelector('.guest-shell')).toBe(shell);
        expect(fixture.nativeElement.querySelector('router-outlet')).toBe(outlet);
      });
    }
  }

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  for (const rejected of [false, true]) {
    it(`reports logout navigation ${rejected ? 'rejection' : 'cancellation'} without leaking errors`, async () => {
      const router = TestBed.inject(Router);
      jest
        .spyOn(router, 'navigate')
        .mockReset()
        .mockImplementation(() =>
          rejected ? Promise.reject(new Error('private-route-details')) : Promise.resolve(false),
        );
      const session = TestBed.inject(SessionService);
      jest.spyOn(session, 'logout').mockReset().mockReturnValue(of(undefined));
      const fixture = TestBed.createComponent(App);
      fixture.componentInstance.resetSession();
      await Promise.resolve();
      expect(router.navigate).toHaveBeenCalledTimes(1);
      expect(router.navigate).toHaveBeenCalledWith(['/auth']);
      expect(fixture.componentInstance.sessionError()).toContain('Halaman masuk');
      expect(fixture.componentInstance.sessionError()).not.toContain('private-route-details');
    });
  }

  it('does not navigate or clear the session when the logout request fails', () => {
    const router = TestBed.inject(Router);
    const navigate = jest.spyOn(router, 'navigate').mockReset();
    const session = TestBed.inject(SessionService);
    session.useDemo('BUYER');
    jest
      .spyOn(session, 'logout')
      .mockReset()
      .mockReturnValue(throwError(() => new Error('request-failed')));
    const fixture = TestBed.createComponent(App);
    fixture.componentInstance.resetSession();
    expect(navigate).not.toHaveBeenCalled();
    expect(session.mode()).toBe('demo');
    expect(fixture.componentInstance.sessionError()).toContain('Logout belum berhasil');
  });

  it('should render the application outlet for a guest session', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.guest-shell')).toBeTruthy();
  });

  it('loads the demo store only once a demo session starts and reads its wallet', async () => {
    const fixture = TestBed.createComponent(App);
    const session = TestBed.inject(SessionService);
    fixture.detectChanges();
    expect(fixture.componentInstance.buyerWallet()).toBeNull();

    session.useDemo('BUYER');
    fixture.detectChanges();
    // The store arrives through a dynamic import.
    for (let attempt = 0; attempt < 50 && !fixture.componentInstance.buyerWallet(); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      fixture.detectChanges();
    }

    expect(fixture.componentInstance.buyerWallet()?.userId).toBe(session.user().id);
  });

  it('renders the marketplace header for a buyer session', () => {
    const fixture = TestBed.createComponent(App);
    const session = TestBed.inject(SessionService);

    session.useDemo('BUYER');
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.buyer-shell')).toBeTruthy();
    expect(compiled.querySelector('.marketplace-header')).toBeTruthy();
    expect(compiled.querySelector('.sidebar')).toBeFalsy();
    expect(compiled.querySelector('.marketplace-nav')?.textContent).toContain('Sewa Langsung');
    expect(compiled.querySelector('.marketplace-nav')?.textContent).toContain('Lelang Balik');
    expect(compiled.querySelector('.marketplace-nav')?.textContent).toContain('Pesanan');
    expect(compiled.querySelector('.wallet-summary')?.textContent).toContain('Saldo wallet');
    // Dark lettering on the white header; the white-lettered logo is for the dark theme.
    expect(compiled.querySelector<HTMLImageElement>('.marketplace-brand-logo')?.src).toContain(
      '/images/brand/imani-prima-logo-dark.png',
    );
    expect(compiled.querySelector('.marketplace-status-strip')).toBeNull();
    expect(compiled.querySelector('.backend-context')).toBeNull();
    // The profile link is named by what it shows: the account name and role.
    const identity = compiled.querySelector('a.marketplace-identity');
    expect(identity?.getAttribute('aria-label')).toBeNull();
    expect(identity?.textContent).toContain('Buyer');
    expect(compiled.querySelector('[aria-label="Keluar"]')).toBeTruthy();
  });

  it('renders only Seller navigation for a Seller session', () => {
    const fixture = TestBed.createComponent(App);
    const session = TestBed.inject(SessionService);

    session.useDemo('VENDOR');
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    const navigation = compiled.querySelector('.nav-list')?.textContent || '';
    expect(compiled.querySelector('.seller-shell')).toBeTruthy();
    expect(compiled.querySelector('.system-status')).toBeNull();
    expect(navigation).toContain('Ringkasan');
    expect(navigation).toContain('Listing & Jadwal');
    expect(navigation).toContain('Permintaan Buyer');
    expect(navigation).toContain('Pesanan Masuk');
    expect(navigation).not.toContain('Jelajahi Sewa');
    expect(navigation).not.toContain('Operasional');
    expect(compiled.querySelector('[aria-label="Keluar"]')).toBeTruthy();
  });

  it('renders only Administration navigation for an Administrator session', () => {
    const fixture = TestBed.createComponent(App);
    const session = TestBed.inject(SessionService);

    session.useDemo('ADMIN');
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    const navigation = compiled.querySelector('.nav-list')?.textContent || '';
    expect(compiled.querySelector('.app-shell')).toBeTruthy();
    expect(compiled.querySelector('.seller-shell')).toBeFalsy();
    expect(compiled.querySelector('.system-status')).toBeNull();
    expect(navigation).toContain('Operasional');
    expect(navigation).toContain('Konfigurasi');
    expect(navigation).toContain('Verifikasi Akun');
    expect(navigation).toContain('Review Listing');
    expect(navigation).not.toContain('Jelajahi Sewa');
    expect(navigation).not.toContain('Listing & Jadwal');
    expect(compiled.querySelector('[aria-label="Keluar"]')).toBeTruthy();
  });

  it('shows an unavailable wallet state when the buyer wallet request fails', () => {
    const fixture = TestBed.createComponent(App);
    const api = TestBed.inject(ApiClientService);
    api.setAccessToken('test-access-token');
    api.refreshedSession.set({
      user: {
        id: 'buyer-api',
        name: 'Buyer API',
        email: 'buyer.api@example.test',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE',
        roles: ['BUYER'],
      },
      tokens: { accessToken: 'test-access-token', tokenType: 'Bearer' },
    });
    fixture.detectChanges();

    const http = TestBed.inject(HttpTestingController);
    http.expectOne(`${environment.apiBaseUrl}/health`).flush({ data: { status: 'ok' } });
    http
      .expectOne(`${environment.apiBaseUrl}/wallet/me`)
      .flush({ message: 'Wallet unavailable' }, { status: 503, statusText: 'Unavailable' });
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.wallet-summary strong')?.textContent).toContain(
      'Tidak tersedia',
    );
  });
});
