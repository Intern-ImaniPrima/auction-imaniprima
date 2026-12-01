import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import {
  Observable,
  catchError,
  finalize,
  map,
  of,
  shareReplay,
  switchMap,
  throwError,
  defer,
  from,
  firstValueFrom,
} from 'rxjs';

import { environment } from '../../environments/environment';
import { ApiResponse, AuthData } from './models';

const ACCESS_TOKEN_KEY = 'auction_access_token';
const REFRESH_TOKEN_KEY = 'auction_refresh_token';
const SESSION_USER_KEY = 'auction_session_user';
const SESSION_MODE_KEY = 'auction_session_mode';
const SESSION_EVENT_KEY = 'auction_session_event';
const COOKIE_PATHS = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/session',
  '/auth/refresh',
  '/auth/logout',
  '/auth/password/change',
]);

type ApiMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

interface ApiRequestOptions {
  idempotencyKey?: string;
}

@Injectable({
  providedIn: 'root',
})
export class ApiClientService {
  private readonly http = inject(HttpClient);
  private readonly token = signal<string | null>(null);
  private refreshRequest$: Observable<AuthData> | null = null;
  private lockTail: Promise<unknown> = Promise.resolve();
  private generation = 0;
  readonly crossTabChange = signal<string | null>(null);

  readonly apiStatus = signal<'unknown' | 'online' | 'offline'>('unknown');
  readonly authExpired = signal(false);
  readonly refreshedSession = signal<AuthData | null>(null);

  constructor() {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== SESSION_EVENT_KEY || !event.newValue) return;
      if (event.newValue.startsWith('refresh:') && this.token()) {
        this.resumeSession().subscribe({
          error: (error) => {
            if (error instanceof HttpErrorResponse && error.status === 401)
              this.expireAuthSession();
          },
        });
      } else if (!event.newValue.startsWith('refresh:')) {
        this.crossTabChange.set(event.newValue);
        this.expireAuthSession();
      }
    };
    window.addEventListener('storage', onStorage);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('storage', onStorage));
  }

  setAccessToken(token: string | null): void {
    this.token.set(token);
    if (token) {
      this.authExpired.set(false);
    }
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
  }

  getAccessToken(): string | null {
    return this.token();
  }

  clearSession(): void {
    this.generation++;
    this.token.set(null);
    this.refreshedSession.set(null);
  }

  resumeSession(): Observable<AuthData> {
    return this.cookieRequest<AuthData>('/auth/session', {});
  }

  announceSession(action: 'login' | 'logout' | 'refresh'): void {
    localStorage.setItem(SESSION_EVENT_KEY, `${action}:${crypto.randomUUID()}`);
  }

  get<T>(path: string): Observable<T> {
    return this.request<T>('GET', path);
  }

  getBlob(path: string): Observable<Blob> {
    return this.sessionRequest(path, () => this.requestBlobOnce(path));
  }

  post<T>(path: string, body: unknown, options: ApiRequestOptions = {}): Observable<T> {
    return this.request<T>('POST', path, body, options);
  }

  patch<T>(path: string, body: unknown = {}): Observable<T> {
    return this.request<T>('PATCH', path, body);
  }

  put<T>(path: string, body: unknown = {}): Observable<T> {
    return this.request<T>('PUT', path, body);
  }

  delete<T>(path: string): Observable<T> {
    return this.request<T>('DELETE', path);
  }

  checkHealth(): void {
    this.http
      .get<ApiResponse<{ status: string }>>(this.url('/health'))
      .pipe(
        map(() => 'online' as const),
        catchError(() => of('offline' as const)),
      )
      .subscribe((status) => this.apiStatus.set(status));
  }

  private request<T>(
    method: ApiMethod,
    path: string,
    body?: unknown,
    options: ApiRequestOptions = {},
  ): Observable<T> {
    const operation = () => this.requestOnce<T>(method, path, body, options);
    return this.isAuthPath(path) ? operation() : this.sessionRequest(path, operation);
  }

  private sessionRequest<T>(path: string, operation: () => Observable<T>): Observable<T> {
    return defer(() => {
      const generation = this.generation;
      const current = (data: T): T => {
        if (generation !== this.generation) throw this.staleSessionError();
        return data;
      };
      return operation().pipe(
        map(current),
        catchError((error) => {
          if (generation !== this.generation) return throwError(() => this.staleSessionError());
          if (!this.canRefresh(error, path)) return throwError(() => error);
          return this.refreshAccessToken().pipe(
            switchMap(() => {
              if (generation !== this.generation) return throwError(() => this.staleSessionError());
              return operation().pipe(map(current));
            }),
            catchError((retryError) => {
              if (
                generation === this.generation &&
                retryError instanceof HttpErrorResponse &&
                retryError.status === 401
              )
                this.expireAuthSession();
              return throwError(() => retryError);
            }),
          );
        }),
      );
    });
  }

  private requestOnce<T>(
    method: ApiMethod,
    path: string,
    body?: unknown,
    options: ApiRequestOptions = {},
  ): Observable<T> {
    const requestUrl = this.url(path);
    if (method === 'POST' && COOKIE_PATHS.has(path)) return this.cookieRequest<T>(path, body);
    const requestOptions = { headers: this.headers(options), withCredentials: true };
    let response$: Observable<ApiResponse<T>>;

    if (method === 'GET') {
      response$ = this.http.get<ApiResponse<T>>(requestUrl, requestOptions);
    } else if (method === 'POST') {
      response$ = this.http.post<ApiResponse<T>>(requestUrl, body, requestOptions);
    } else if (method === 'DELETE') {
      response$ = this.http.delete<ApiResponse<T>>(requestUrl, requestOptions);
    } else if (method === 'PUT') {
      response$ = this.http.put<ApiResponse<T>>(requestUrl, body, requestOptions);
    } else {
      response$ = this.http.patch<ApiResponse<T>>(requestUrl, body, requestOptions);
    }

    return response$.pipe(map((response) => response.data));
  }

  private requestBlobOnce(path: string): Observable<Blob> {
    return this.http.get(this.url(path), {
      headers: this.headers(),
      withCredentials: true,
      responseType: 'blob',
    });
  }

  private refreshAccessToken(): Observable<AuthData> {
    if (!this.refreshRequest$) {
      const revision = localStorage.getItem(SESSION_EVENT_KEY);
      this.refreshRequest$ = this.cookieRequest<AuthData>('/auth/refresh', {}, revision).pipe(
        catchError((error) => {
          if (error instanceof HttpErrorResponse && error.status === 401) this.expireAuthSession();
          return throwError(() => error);
        }),
        finalize(() => {
          this.refreshRequest$ = null;
        }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    }

    return this.refreshRequest$;
  }

  private canRefresh(error: unknown, path: string): boolean {
    return (
      error instanceof HttpErrorResponse &&
      error.status === 401 &&
      !this.isAuthPath(path) &&
      Boolean(this.token())
    );
  }

  private storeAuthSession(data: AuthData): void {
    this.setAccessToken(data.tokens.accessToken);
    localStorage.setItem(SESSION_USER_KEY, JSON.stringify(data.user));
    localStorage.setItem(SESSION_MODE_KEY, 'api');
    this.refreshedSession.set(data);
  }

  private expireAuthSession(): void {
    this.clearSession();
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    localStorage.removeItem(SESSION_USER_KEY);
    localStorage.removeItem(SESSION_MODE_KEY);
    this.refreshedSession.set(null);
    this.authExpired.set(true);
  }

  private isAuthPath(path: string): boolean {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    return normalizedPath.startsWith('/auth/');
  }

  private url(path: string): string {
    return `${environment.apiBaseUrl}${path.startsWith('/') ? path : `/${path}`}`;
  }

  private headers(options: ApiRequestOptions = {}): HttpHeaders {
    const headers: Record<string, string> = {};

    if (this.token()) {
      headers['Authorization'] = `Bearer ${this.token()}`;
    }

    if (options.idempotencyKey) {
      headers['Idempotency-Key'] = options.idempotencyKey;
    }

    return new HttpHeaders(headers);
  }

  private cookieRequest<T>(path: string, body: unknown, revision?: string | null): Observable<T> {
    return defer(() => {
      const generation = this.generation;
      return from(
        this.withSessionLock(async () => {
          if (generation !== this.generation) throw this.staleSessionError();
          const changed =
            path === '/auth/refresh' && revision !== localStorage.getItem(SESSION_EVENT_KEY);
          const actualPath = changed ? '/auth/session' : path;
          const response = await firstValueFrom(
            this.http.post<ApiResponse<T>>(this.url(actualPath), body, {
              // A signed-in password change also proves the current session with its bearer token.
              headers: new HttpHeaders({
                'X-Session-Transport': 'cookie',
                ...(path === '/auth/password/change' && this.token()
                  ? { Authorization: `Bearer ${this.token()}` }
                  : {}),
              }),
              withCredentials: true,
            }),
          );
          if (generation !== this.generation) throw this.staleSessionError();
          if (path === '/auth/logout') this.clearSession();
          else if (
            response.data &&
            typeof response.data === 'object' &&
            'tokens' in response.data &&
            'user' in response.data
          ) {
            if (path === '/auth/login' || path === '/auth/register') this.generation++;
            this.storeAuthSession(response.data as unknown as AuthData);
          }
          if (path === '/auth/refresh' && !changed) this.announceSession('refresh');
          return { data: response.data, generation: this.generation };
        }),
      ).pipe(
        map((result) => {
          if (result.generation !== this.generation) throw this.staleSessionError();
          return result.data;
        }),
      );
    });
  }

  private staleSessionError(): HttpErrorResponse {
    return new HttpErrorResponse({
      status: 409,
      statusText: 'Session changed in another operation',
    });
  }

  private async withSessionLock<T>(operation: () => Promise<T>): Promise<T> {
    if (navigator.locks) return await navigator.locks.request('imani-browser-session', operation);
    const result = this.lockTail.then(operation, operation);
    this.lockTail = result.catch(() => undefined);
    return result;
  }
}
