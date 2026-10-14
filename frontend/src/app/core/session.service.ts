import { Injectable, effect, inject, signal } from '@angular/core';
import { Observable, catchError, finalize, map, of, shareReplay, tap } from 'rxjs';

import { ApiClientService } from './api-client.service';
import { AuthData, LoginResult, RoleName, User, VerificationStatus } from './models';

export type SessionMode = 'guest' | 'demo' | 'api';

const GUEST_USER: User = {
  id: 'guest',
  name: 'Belum login',
  email: '-',
  verificationStatus: 'UNVERIFIED',
  status: 'ACTIVE',
  roles: [],
};

const DEMO_USERS: Record<RoleName, User> = {
  BUYER: {
    id: 'demo-buyer',
    name: 'Buyer Demo',
    email: 'buyer.demo@imaniprima.local',
    verificationStatus: 'VERIFIED',
    status: 'ACTIVE',
    roles: ['BUYER'],
  },
  VENDOR: {
    id: 'demo-vendor',
    name: 'Vendor Demo',
    email: 'vendor.demo@imaniprima.local',
    verificationStatus: 'VERIFIED',
    status: 'ACTIVE',
    roles: ['VENDOR'],
  },
  ADMIN: {
    id: 'demo-admin',
    name: 'Admin Demo',
    email: 'admin.demo@imaniprima.local',
    verificationStatus: 'VERIFIED',
    status: 'ACTIVE',
    roles: ['ADMIN'],
  },
};

const ACCESS_TOKEN_KEY = 'auction_access_token';
const REFRESH_TOKEN_KEY = 'auction_refresh_token';
const SESSION_USER_KEY = 'auction_session_user';
const SESSION_MODE_KEY = 'auction_session_mode';

@Injectable({
  providedIn: 'root',
})
export class SessionService {
  private readonly api = inject(ApiClientService);
  private restored = false;
  private restoration$: Observable<boolean> | null = null;
  readonly user = signal<User>(GUEST_USER);
  readonly mode = signal<SessionMode>('guest');

  constructor() {
    this.clearApiSessionStorage();

    effect(() => {
      const refreshedSession = this.api.refreshedSession();

      if (refreshedSession) {
        this.mode.set('api');
        this.user.set(refreshedSession.user);
      }

      if (this.api.authExpired()) {
        this.setGuestSession();
      }
    });
    effect(() => {
      const change = this.api.crossTabChange();
      if (change) {
        this.restored = !change.startsWith('login:');
        this.setGuestSession();
      }
    });
  }

  ensureRestored(): Observable<boolean> {
    if (this.restored || this.isActiveSession()) return of(true);
    if (!this.restoration$) {
      this.restoration$ = this.api.resumeSession().pipe(
        tap((data) => this.setApiSession(data, false)),
        map(() => true),
        catchError(() => {
          this.setGuestSession();
          return of(true);
        }),
        tap(() => {
          this.restored = true;
        }),
        finalize(() => {
          this.restoration$ = null;
        }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    }
    return this.restoration$;
  }

  login(email: string, password: string, mfaCode?: string): Observable<LoginResult> {
    return this.api
      .post<LoginResult>('/auth/login', { email, password, ...(mfaCode ? { mfaCode } : {}) })
      .pipe(
        tap((data) => {
          if ('tokens' in data) this.setApiSession(data);
        }),
      );
  }

  register(
    name: string,
    email: string,
    password: string,
    role: 'BUYER' | 'VENDOR',
  ): Observable<AuthData> {
    return this.api
      .post<AuthData>('/auth/register', { name, email, password, role })
      .pipe(tap((data) => this.setApiSession(data)));
  }

  refreshCurrentUser(): Observable<User> {
    if (this.mode() !== 'api') {
      return of(this.user());
    }

    return this.api.get<User>('/users/me').pipe(tap((user) => this.storeCurrentUser(user)));
  }

  updateVerificationStatus(status: VerificationStatus): void {
    this.storeCurrentUser({
      ...this.user(),
      verificationStatus: status,
    });
  }

  useDemo(role: RoleName): void {
    this.restored = true;
    this.clearApiSessionStorage();
    this.mode.set('demo');
    this.user.set(DEMO_USERS[role]);
  }

  logout(): Observable<void> {
    if (this.mode() === 'api') {
      return this.api.post<{ revoked: boolean }>('/auth/logout', {}).pipe(
        tap(() => {
          this.clearLocalSession();
        }),
        map(() => undefined),
      );
    }

    this.setGuestSession();
    return of(undefined);
  }

  hasRole(role: RoleName): boolean {
    return this.user().roles.includes(role);
  }

  // Also used after the server confirms credential revocation but logout is unavailable.
  clearLocalSession(): void {
    this.restored = true;
    this.setGuestSession();
    this.api.announceSession('logout');
  }

  isActiveSession(): boolean {
    return this.mode() !== 'guest';
  }

  homeRoute(): string {
    if (this.user().mfaEnrollmentRequired) return '/account/security';
    if (this.hasRole('BUYER')) return '/rentals';
    if (this.hasRole('VENDOR')) return '/assets';
    if (this.hasRole('ADMIN')) return '/admin';
    return '/dashboard';
  }

  private setApiSession(data: AuthData, announce = true): void {
    this.restored = true;
    this.api.setAccessToken(data.tokens.accessToken);
    localStorage.setItem(SESSION_MODE_KEY, 'api');
    this.mode.set('api');
    this.storeCurrentUser(data.user);
    if (announce) this.api.announceSession('login');
  }

  private storeCurrentUser(user: User): void {
    this.user.set(user);

    if (this.mode() === 'api') {
      localStorage.setItem(SESSION_USER_KEY, JSON.stringify(user));
    }
  }

  updateSecurityUser(user: User): void {
    if (this.mode() === 'api' && user.id === this.user().id) this.storeCurrentUser(user);
  }

  private setDemoSession(role: RoleName): void {
    this.clearApiSessionStorage();
    this.mode.set('demo');
    this.user.set(DEMO_USERS[role]);
  }

  private setGuestSession(): void {
    this.clearApiSessionStorage();
    this.mode.set('guest');
    this.user.set(GUEST_USER);
  }

  private clearApiSessionStorage(): void {
    this.api.clearSession();
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    localStorage.removeItem(SESSION_USER_KEY);
    localStorage.removeItem(SESSION_MODE_KEY);
  }
}
