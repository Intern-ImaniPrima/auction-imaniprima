import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import { SessionService } from '../../core/session.service';
import { MobileNavigation } from './mobile-navigation';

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
    session.useDemo('BUYER');
    expect(fixture.componentInstance.destinations().map((item) => item.path)).toEqual([
      '/rentals',
      '/buyer/requests',
      '/orders',
      '/finance',
    ]);
    session.useDemo('VENDOR');
    expect(fixture.componentInstance.destinations().map((item) => item.path)).toEqual([
      '/dashboard',
      '/assets',
      '/seller/requests',
      '/orders',
    ]);
    session.useDemo('ADMIN');
    expect(fixture.componentInstance.destinations().map((item) => item.path)).toEqual([
      '/admin',
      '/admin/listings',
      '/admin/verifications',
    ]);
  });

  it('retains the parent destination on detail and checkout routes', () => {
    const fixture = TestBed.createComponent(MobileNavigation);
    const session = TestBed.inject(SessionService);
    const route = jest.spyOn(TestBed.inject(Router), 'url', 'get');
    session.useDemo('BUYER');
    route.mockReturnValue('/checkout/rentals/rental-id?step=confirm');
    expect(fixture.componentInstance.isActive(fixture.componentInstance.destinations()[0])).toBe(
      true,
    );
    route.mockReturnValue('/orders/rentals/rental-id');
    expect(fixture.componentInstance.isActive(fixture.componentInstance.destinations()[2])).toBe(
      true,
    );
    session.useDemo('ADMIN');
    route.mockReturnValue('/admin/listings');
    expect(fixture.componentInstance.isActive(fixture.componentInstance.destinations()[0])).toBe(
      false,
    );
    expect(fixture.componentInstance.isActive(fixture.componentInstance.destinations()[1])).toBe(
      true,
    );
  });

  it('provides administrator configuration access and emits logout from the account sheet', () => {
    const fixture = TestBed.createComponent(MobileNavigation);
    TestBed.inject(SessionService).useDemo('ADMIN');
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
