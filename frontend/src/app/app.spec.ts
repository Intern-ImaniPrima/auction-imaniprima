import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { App } from './app';
import { SessionService } from './core/session.service';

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

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render the application outlet for a guest session', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.guest-shell')).toBeTruthy();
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
    expect(compiled.querySelector('.wallet-summary')?.textContent).toContain('Saldo simulasi');
    expect(compiled.querySelector<HTMLImageElement>('.marketplace-brand-logo')?.src).toContain(
      '/images/brand/imani-prima-logo.png',
    );
    expect(compiled.querySelector('.marketplace-status-strip')?.textContent).toContain(
      'Pembayaran hanya simulasi',
    );
    expect(compiled.querySelector('.backend-context')?.textContent).toContain(
      'Mode demo - data lokal',
    );
    expect(compiled.querySelector('[aria-label="Status akun Buyer"]')).toBeTruthy();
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
    expect(navigation).toContain('Operasional');
    expect(navigation).toContain('Konfigurasi');
    expect(navigation).toContain('Verifikasi Akun');
    expect(navigation).toContain('Review Listing');
    expect(navigation).not.toContain('Jelajahi Sewa');
    expect(navigation).not.toContain('Listing & Jadwal');
    expect(compiled.querySelector('[aria-label="Keluar"]')).toBeTruthy();
  });

  it('shows an unavailable wallet state when the buyer wallet request fails', () => {
    localStorage.setItem('auction_access_token', 'test-access-token');
    localStorage.setItem('auction_session_mode', 'api');
    localStorage.setItem(
      'auction_session_user',
      JSON.stringify({
        id: 'buyer-api',
        name: 'Buyer API',
        email: 'buyer.api@example.test',
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE',
        roles: ['BUYER'],
      }),
    );

    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const http = TestBed.inject(HttpTestingController);
    http.expectOne('http://localhost:3000/api/v1/health').flush({ data: { status: 'ok' } });
    http
      .expectOne('http://localhost:3000/api/v1/wallet/me')
      .flush({ message: 'Wallet unavailable' }, { status: 503, statusText: 'Unavailable' });
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.wallet-summary strong')?.textContent).toContain(
      'Tidak tersedia',
    );
  });
});
