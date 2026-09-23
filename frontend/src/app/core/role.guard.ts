import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { RoleName } from './models';
import { SessionService } from './session.service';

export const roleGuard: CanActivateFn = (route) => {
  const router = inject(Router);
  const session = inject(SessionService);
  const allowedRoles = route.data['roles'] as RoleName[] | undefined;

  if (!session.isActiveSession()) {
    return router.createUrlTree(['/auth']);
  }

  if (!allowedRoles || allowedRoles.length === 0) {
    return true;
  }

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
};

export const activeSessionGuard: CanActivateFn = () => {
  const router = inject(Router);
  const session = inject(SessionService);

  if (session.isActiveSession()) {
    return true;
  }

  return router.createUrlTree(['/auth']);
};

export const guestOnlyGuard: CanActivateFn = () => {
  const router = inject(Router);
  const session = inject(SessionService);

  if (!session.isActiveSession()) {
    return true;
  }

  return router.createUrlTree([session.homeRoute()]);
};
