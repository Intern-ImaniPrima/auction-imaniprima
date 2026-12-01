import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import { SessionService } from '../../core/session.service';
import { MobileNavigation } from './mobile-navigation';
import { RoleName } from '../../core/models';
// A signed-in API session without a network round trip; the role decides the shell.
function signIn(session: SessionService, role: RoleName): void {
  session.user.set({
    id: `test-${role.toLowerCase()}`,
    name: `${role === 'VENDOR' ? 'Seller' : role === 'ADMIN' ? 'Admin' : 'Buyer'} Uji`,
    email: `${role.toLowerCase()}@example.test`,
    verificationStatus: 'VERIFIED',
    status: 'ACTIVE',
    roles: [role],
  });
  session.mode.set('api');
}

describe('MobileNavigation', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      imports: [MobileNavigation],
      providers: [provideHttpClient(), provideRouter([])],
    });
  });

  it('keeps primary destinations specific to each role', () => {
    const fixture = TestBed.createComponent(MobileNavigation);
    const session = TestBed.inject(SessionService);
    signIn(session, 'BUYER');
    expect(fixture.componentInstance.destinations().map((item) => item.path)).toEqual([
      '/peta',
      '/beranda',
      '/rentals',
      '/buyer/requests',
    ]);
    signIn(session, 'VENDOR');
    expect(fixture.componentInstance.destinations().map((item) => item.path)).toEqual([
      '/dashboard',
      '/assets',
      '/seller/requests',
      '/orders',
    ]);
    signIn(session, 'ADMIN');
    expect(fixture.componentInstance.destinations().map((item) => item.path)).toEqual([
      '/admin',
      '/admin/listings',
      '/admin/verifications',
    ]);
  });
  it('exposes map then home with a login action before login, not private account actions', () => {
    const fixture = TestBed.createComponent(MobileNavigation);
    fixture.detectChanges();
    expect(fixture.componentInstance.destinations().map((item) => item.path)).toEqual([
      '/peta',
      '/beranda',
      '/rentals',
      '/lelang-balik',
    ]);
    expect(fixture.nativeElement.querySelector('nav a[href="/auth"]')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('nav button[aria-haspopup="dialog"]')).toBeNull();
  });

  it('retains the parent destination on detail and checkout routes', () => {
    const fixture = TestBed.createComponent(MobileNavigation);
    const session = TestBed.inject(SessionService);
    const route = jest.spyOn(TestBed.inject(Router), 'url', 'get');
    signIn(session, 'BUYER');
    route.mockReturnValue('/checkout/rentals/rental-id?step=confirm');
    expect(fixture.componentInstance.isActive(fixture.componentInstance.destinations()[2])).toBe(
      true,
    );
    route.mockReturnValue('/orders/rentals/rental-id');
    expect(fixture.componentInstance.isActive(fixture.componentInstance.destinations()[3])).toBe(
      false,
    );
    expect(fixture.componentInstance.isAccountActive()).toBe(true);
    signIn(session, 'ADMIN');
    route.mockReturnValue('/admin/listings');
    expect(fixture.componentInstance.isActive(fixture.componentInstance.destinations()[0])).toBe(
      false,
    );
    expect(fixture.componentInstance.isActive(fixture.componentInstance.destinations()[1])).toBe(
      true,
    );
  });

  it('keeps reverse discovery and private requests in one primary module, with orders in Account', () => {
    const fixture = TestBed.createComponent(MobileNavigation);
    signIn(TestBed.inject(SessionService), 'BUYER');
    const route = jest.spyOn(TestBed.inject(Router), 'url', 'get');
    for (const url of ['/buyer/requests/one', '/lelang-balik/two', '/auctions/three?tab=bids']) {
      route.mockReturnValue(url);
      expect(fixture.componentInstance.isActive(fixture.componentInstance.destinations()[3])).toBe(
        true,
      );
    }
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('dialog a[href="/lelang-balik"]')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('dialog a[href="/orders"]')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('dialog a[href="/buyer/requests"]')).toBeNull();
  });

  it('provides administrator configuration access and emits logout from the account sheet', () => {
    const fixture = TestBed.createComponent(MobileNavigation);
    signIn(TestBed.inject(SessionService), 'ADMIN');
    fixture.detectChanges();
    const emitted = jest.fn();
    fixture.componentInstance.logout.subscribe(emitted);
    const root = fixture.nativeElement as HTMLElement;
    const dialog = root.querySelector('dialog')!;
    dialog.close = jest.fn();
    expect(root.querySelector('a[href="/admin/configuration"]')).toBeTruthy();
    expect(root.querySelector('a[href="/verifications"]')).toBeFalsy();
    fixture.componentInstance.endSession();
    expect(dialog.close).toHaveBeenCalledTimes(1);
    expect(emitted).toHaveBeenCalledTimes(1);
  });

  it('highlights the account menu on verification and configuration pages', () => {
    const fixture = TestBed.createComponent(MobileNavigation);
    const route = jest.spyOn(TestBed.inject(Router), 'url', 'get');
    route.mockReturnValue('/verifications');
    expect(fixture.componentInstance.isAccountActive()).toBe(true);
    route.mockReturnValue('/admin/configuration?section=categories');
    expect(fixture.componentInstance.isAccountActive()).toBe(true);
    route.mockReturnValue('/rentals');
    expect(fixture.componentInstance.isAccountActive()).toBe(false);
  });
});
