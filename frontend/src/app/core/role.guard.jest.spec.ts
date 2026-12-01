import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  CanActivateFn,
  RouterStateSnapshot,
  UrlTree,
  provideRouter,
} from '@angular/router';
import { Observable, Subject, firstValueFrom, of } from 'rxjs';
import { User } from './models';
import { SessionService } from './session.service';
import {
  activeSessionGuard,
  guestOnlyGuard,
  publicMarketplaceGuard,
  roleGuard,
} from './role.guard';

describe('Route guards after browser session restoration', () => {
  const user = signal<User>({
    id: 'guard-user',
    name: 'Guard user',
    email: 'guard@example.test',
    verificationStatus: 'VERIFIED',
    status: 'ACTIVE',
    roles: ['BUYER'],
  });
  let active: boolean;
  let restore: ReturnType<typeof jest.fn>;
  function run(guard: CanActivateFn, data = {}): Observable<boolean | UrlTree> {
    return TestBed.runInInjectionContext(() =>
      guard({ data } as ActivatedRouteSnapshot, {} as RouterStateSnapshot),
    ) as Observable<boolean | UrlTree>;
  }
  beforeEach(() => {
    active = true;
    user.update((value) => ({ ...value, roles: ['BUYER'], mfaEnrollmentRequired: false }));
    restore = jest.fn().mockReturnValue(of(true));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: SessionService,
          useValue: {
            user,
            ensureRestored: restore,
            isActiveSession: () => active,
            homeRoute: () =>
              user().roles.includes('VENDOR')
                ? '/assets'
                : user().roles.includes('ADMIN')
                  ? '/admin'
                  : '/rentals',
          },
        },
      ],
    });
  });
  for (const role of ['BUYER', 'VENDOR', 'ADMIN'] as const) {
    it(`allows the server-restored ${role} role into its own workspace`, async () => {
      user.update((value) => ({ ...value, roles: [role] }));
      expect(await firstValueFrom(run(roleGuard, { roles: [role] }))).toBe(true);
      expect(restore).toHaveBeenCalled();
    });
  }
  it('waits for restoration before deciding whether an unauthenticated user is allowed', async () => {
    const pending = new Subject<boolean>();
    active = false;
    restore.mockReturnValue(pending);
    const result = firstValueFrom(run(roleGuard, { roles: ['BUYER'] }));
    active = true;
    pending.next(true);
    pending.complete();
    expect(await result).toBe(true);
  });
  it('redirects an unavailable server session to login', async () => {
    active = false;
    expect(String(await firstValueFrom(run(activeSessionGuard)))).toBe('/auth');
  });
  it('does not grant protected access after a transient restoration failure', async () => {
    active = false;
    restore.mockReturnValue(of(false));
    expect(String(await firstValueFrom(run(roleGuard, { roles: ['BUYER'] })))).toBe('/auth');
    expect(String(await firstValueFrom(run(activeSessionGuard)))).toBe('/auth');
  });
  it('does not allow Buyer to enter Administration', async () => {
    expect(String(await firstValueFrom(run(roleGuard, { roles: ['ADMIN'] })))).toContain(
      '/access-denied',
    );
  });
  it('redirects restored guests away from login into their workspace', async () => {
    user.update((value) => ({ ...value, roles: ['VENDOR'] }));
    expect(String(await firstValueFrom(run(guestOnlyGuard)))).toBe('/assets');
  });
  it('allows public map/home for guests without granting any protected workspace', async () => {
    active = false;
    restore.mockReturnValue(of(false));
    expect(await firstValueFrom(run(publicMarketplaceGuard))).toBe(true);
    expect(String(await firstValueFrom(run(roleGuard, { roles: ['BUYER'] })))).toBe('/auth');
  });
  it('does not bypass mandatory MFA enrollment through a public marketplace route', async () => {
    user.update((value) => ({ ...value, roles: ['ADMIN'], mfaEnrollmentRequired: true }));
    expect(String(await firstValueFrom(run(publicMarketplaceGuard)))).toBe('/account/security');
  });
  it('allows guest discovery with Buyer route metadata but preserves signed-in role boundaries', async () => {
    active = false;
    expect(await firstValueFrom(run(publicMarketplaceGuard, { roles: ['BUYER'] }))).toBe(true);
    active = true;
    user.update((value) => ({ ...value, roles: ['VENDOR'] }));
    expect(String(await firstValueFrom(run(publicMarketplaceGuard, { roles: ['BUYER'] })))).toBe(
      '/access-denied',
    );
  });
  it('enforces MFA enrollment but keeps the enrollment page accessible', async () => {
    user.update((value) => ({ ...value, roles: ['ADMIN'], mfaEnrollmentRequired: true }));
    expect(String(await firstValueFrom(run(roleGuard, { roles: ['ADMIN'] })))).toBe(
      '/account/security',
    );
    expect(String(await firstValueFrom(run(activeSessionGuard)))).toBe('/account/security');
    expect(await firstValueFrom(run(activeSessionGuard, { allowMfaEnrollment: true }))).toBe(true);
  });
});
