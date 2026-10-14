import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { SessionService } from '../../core/session.service';
import { AccessDeniedPage } from './access-denied-page';

describe('AccessDeniedPage session changes', () => {
  let fixture: ComponentFixture<AccessDeniedPage>;
  let logout: ReturnType<typeof jest.fn>;
  let router: Router;

  beforeEach(async () => {
    logout = jest.fn().mockReturnValue(of(undefined));
    await TestBed.configureTestingModule({
      imports: [AccessDeniedPage],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: { get: () => null } } } },
        {
          provide: SessionService,
          useValue: {
            logout,
            isActiveSession: () => false,
            hasRole: () => false,
            user: signal({ name: 'Test user', roles: [] }),
          },
        },
      ],
    }).compileComponents();
    router = TestBed.inject(Router);
    jest.spyOn(router, 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(AccessDeniedPage);
    fixture.detectChanges();
  });

  it('navigates to login after successful logout', async () => {
    fixture.componentInstance.changeSession();
    await Promise.resolve();
    expect(router.navigate).toHaveBeenCalledTimes(1);
    expect(router.navigate).toHaveBeenCalledWith(['/auth']);
    expect(fixture.componentInstance.error()).toBeNull();
  });
  it('shows logout API failure without navigating', () => {
    logout.mockReturnValue(throwError(() => new Error('private-request-details')));
    fixture.componentInstance.changeSession();
    fixture.detectChanges();
    expect(router.navigate).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain(
      'Logout belum berhasil',
    );
    expect(fixture.componentInstance.error()).not.toContain('private-request-details');
  });
  for (const rejected of [false, true]) {
    it(`reports navigation ${rejected ? 'rejection' : 'cancellation'}`, async () => {
      jest
        .mocked(router.navigate)
        .mockImplementation(() =>
          rejected ? Promise.reject(new Error('private-route-details')) : Promise.resolve(false),
        );
      fixture.componentInstance.changeSession();
      await Promise.resolve();
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain(
        'Halaman masuk',
      );
      expect(fixture.componentInstance.error()).not.toContain('private-route-details');
    });
  }
});
