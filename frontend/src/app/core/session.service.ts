import { Injectable, effect, inject, signal } from '@angular/core';
import { Observable, catchError, map, of, tap } from 'rxjs';

import { ApiClientService } from './api-client.service';
import { AuthData, RoleName, User, VerificationStatus } from './models';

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
  private readonly storedUser = this.readStoredUser();
  private readonly hasStoredToken = Boolean(this.api.getAccessToken());

  readonly user = signal<User>(
    this.hasStoredToken && this.storedUser ? this.storedUser : GUEST_USER,
  );
  readonly mode = signal<SessionMode>(this.hasStoredToken && this.storedUser ? 'api' : 'guest');

  constructor() {
    if (!this.hasStoredToken || !this.storedUser) {
      this.clearApiSessionStorage();
    }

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
  }

  login(email: string, password: string): Observable<AuthData> {
    return this.api
      .post<AuthData>('/auth/login', { email, password })
      .pipe(tap((data) => this.setApiSession(data)));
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
    this.clearApiSessionStorage();
    this.mode.set('demo');
    this.user.set(DEMO_USERS[role]);
  }

  logout(): Observable<void> {
    const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY);

    if (this.mode() === 'api' && refreshToken) {
      return this.api.post<{ revoked: boolean }>('/auth/logout', { refreshToken }).pipe(
        catchError(() => of({ revoked: false })),
        tap(() => this.setGuestSession()),
        map(() => undefined),
      );
    }

    this.setGuestSession();
    return of(undefined);
  }

  hasRole(role: RoleName): boolean {
    return this.user().roles.includes(role);
  }

  isActiveSession(): boolean {
    return this.mode() !== 'guest';
  }

  homeRoute(): string {
    if (this.hasRole('BUYER')) return '/rentals';
    if (this.hasRole('VENDOR')) return '/assets';
    if (this.hasRole('ADMIN')) return '/admin';
    return '/dashboard';
  }

  private setApiSession(data: AuthData): void {
    this.api.setAccessToken(data.tokens.accessToken);
    localStorage.setItem(REFRESH_TOKEN_KEY, data.tokens.refreshToken);
    localStorage.setItem(SESSION_MODE_KEY, 'api');
    this.mode.set('api');
    this.storeCurrentUser(data.user);
  }

  private storeCurrentUser(user: User): void {
    this.user.set(user);

    if (this.mode() === 'api') {
      localStorage.setItem(SESSION_USER_KEY, JSON.stringify(user));
    }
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
    this.api.setAccessToken(null);
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    localStorage.removeItem(SESSION_USER_KEY);
    localStorage.removeItem(SESSION_MODE_KEY);
  }

  private readStoredUser(): User | null {
    const storedMode = localStorage.getItem(SESSION_MODE_KEY);
    const storedUser = localStorage.getItem(SESSION_USER_KEY);

    if (storedMode !== 'api' || !storedUser) {
      return null;
    }

    try {
      const parsed = JSON.parse(storedUser) as User;
      return Array.isArray(parsed.roles) && parsed.roles.length > 0 ? parsed : null;
    } catch {
      return null;
    }
  }
}
