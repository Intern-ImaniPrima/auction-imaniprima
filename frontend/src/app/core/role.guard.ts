import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs';

import { RoleName } from './models';
import { SessionService } from './session.service';

export const roleGuard: CanActivateFn = (route, state) => {
  const router = inject(Router);
  const session = inject(SessionService);
  const allowedRoles = route.data['roles'] as RoleName[] | undefined;

  return session.ensureRestored().pipe(
    map((restored) => {
      if (!restored)
        return router.createUrlTree(['/auth'], { queryParams: { returnUrl: state.url } });
      if (!session.isActiveSession()) {
        return router.createUrlTree(['/auth'], { queryParams: { returnUrl: state.url } });
      }

      if (!allowedRoles || allowedRoles.length === 0) {
        return true;
      }

      if (session.user().mfaEnrollmentRequired) return router.createUrlTree(['/account/security']);

      const hasAllowedRole = session.user().roles.some((role) => allowedRoles.includes(role));

      if (hasAllowedRole) {
        return true;
      }

      return router.createUrlTree(['/access-denied'], {
        queryParams: {
          required: allowedRoles.join(','),
          current: session.user().roles.join(','),
        },
      });
    }),
  );
};

export const activeSessionGuard: CanActivateFn = (route, state) => {
  const router = inject(Router);
  const session = inject(SessionService);

  return session.ensureRestored().pipe(
    map((restored) => {
      if (!restored)
        return router.createUrlTree(['/auth'], { queryParams: { returnUrl: state.url } });
      if (session.isActiveSession()) {
        if (session.user().mfaEnrollmentRequired && !route.data['allowMfaEnrollment']) {
          return router.createUrlTree(['/account/security']);
        }
        return true;
      }

      return router.createUrlTree(['/auth'], { queryParams: { returnUrl: state.url } });
    }),
  );
};

export const guestOnlyGuard: CanActivateFn = () => {
  const router = inject(Router);
  const session = inject(SessionService);

  return session.ensureRestored({ skipWithoutCookieHint: true }).pipe(
    map(() => {
      if (!session.isActiveSession()) {
        return true;
      }

      return router.createUrlTree([session.homeRoute()]);
    }),
  );
};

export const publicMarketplaceGuard: CanActivateFn = (route) => {
  const session = inject(SessionService);
  const router = inject(Router);
  return session.ensureRestored({ skipWithoutCookieHint: true }).pipe(
    map(() => {
      if (!session.isActiveSession()) return true;
      if (session.user().mfaEnrollmentRequired) return router.createUrlTree(['/account/security']);
      const roles = route.data['roles'] as RoleName[] | undefined;
      return roles?.length && !session.user().roles.some((role) => roles.includes(role))
        ? router.createUrlTree(['/access-denied'])
        : true;
    }),
  );
};

export const auctionIndexGuard: CanActivateFn = () => {
  const router = inject(Router);
  const session = inject(SessionService);
  return session
    .ensureRestored()
    .pipe(
      map(() =>
        router.createUrlTree([
          session.user().roles.includes('VENDOR') ? '/seller/requests' : '/buyer/requests',
        ]),
      ),
    );
};
