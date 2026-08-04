import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import {
  Observable,
  catchError,
  finalize,
  map,
  of,
  shareReplay,
  switchMap,
  throwError,
  tap,
} from 'rxjs';

import { environment } from '../../environments/environment';
import { ApiResponse, AuthData } from './models';

const ACCESS_TOKEN_KEY = 'auction_access_token';
const REFRESH_TOKEN_KEY = 'auction_refresh_token';
const SESSION_USER_KEY = 'auction_session_user';
const SESSION_MODE_KEY = 'auction_session_mode';

type ApiMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

interface ApiRequestOptions {
  idempotencyKey?: string;
}

@Injectable({
  providedIn: 'root',
})
export class ApiClientService {
  private readonly http = inject(HttpClient);
  private token: string | null = localStorage.getItem(ACCESS_TOKEN_KEY);
  private refreshRequest$: Observable<AuthData> | null = null;

  readonly apiStatus = signal<'unknown' | 'online' | 'offline'>('unknown');
  readonly authExpired = signal(false);
  readonly refreshedSession = signal<AuthData | null>(null);

  setAccessToken(token: string | null): void {
    this.token = token;
    if (token) {
      this.authExpired.set(false);
      localStorage.setItem(ACCESS_TOKEN_KEY, token);
      return;
    }

    this.authExpired.set(false);
    localStorage.removeItem(ACCESS_TOKEN_KEY);
  }

  getAccessToken(): string | null {
    return this.token;
  }

  get<T>(path: string): Observable<T> {
    return this.request<T>('GET', path);
  }

  getBlob(path: string): Observable<Blob> {
    return this.requestBlobOnce(path).pipe(
      catchError((error) => {
        if (!this.canRefresh(error, path)) {
          return throwError(() => error);
        }

        return this.refreshAccessToken().pipe(
          switchMap(() => this.requestBlobOnce(path)),
          catchError((retryError) => {
            if (retryError instanceof HttpErrorResponse && retryError.status === 401) {
              this.expireAuthSession();
            }

            return throwError(() => retryError);
          }),
        );
      }),
    );
  }

  post<T>(path: string, body: unknown, options: ApiRequestOptions = {}): Observable<T> {
    return this.request<T>('POST', path, body, options);
  }

  patch<T>(path: string, body: unknown = {}): Observable<T> {
    return this.request<T>('PATCH', path, body);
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
    return this.requestOnce<T>(method, path, body, options).pipe(
      catchError((error) => {
        if (!this.canRefresh(error, path)) {
          return throwError(() => error);
        }

        return this.refreshAccessToken().pipe(
          switchMap(() => this.requestOnce<T>(method, path, body, options)),
          catchError((retryError) => {
            if (retryError instanceof HttpErrorResponse && retryError.status === 401) {
              this.expireAuthSession();
            }

            return throwError(() => retryError);
          }),
        );
      }),
    );
  }

  private requestOnce<T>(
    method: ApiMethod,
    path: string,
    body?: unknown,
    options: ApiRequestOptions = {},
  ): Observable<T> {
    const requestUrl = this.url(path);
    const requestOptions = { headers: this.headers(options) };
    let response$: Observable<ApiResponse<T>>;

    if (method === 'GET') {
      response$ = this.http.get<ApiResponse<T>>(requestUrl, requestOptions);
    } else if (method === 'POST') {
      response$ = this.http.post<ApiResponse<T>>(requestUrl, body, requestOptions);
    } else if (method === 'DELETE') {
      response$ = this.http.delete<ApiResponse<T>>(requestUrl, requestOptions);
    } else {
      response$ = this.http.patch<ApiResponse<T>>(requestUrl, body, requestOptions);
    }

    return response$.pipe(map((response) => response.data));
  }

  private requestBlobOnce(path: string): Observable<Blob> {
    return this.http.get(this.url(path), {
      headers: this.headers(),
      responseType: 'blob',
    });
  }

  private refreshAccessToken(): Observable<AuthData> {
    const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY);

    if (!refreshToken) {
      this.expireAuthSession();
      return throwError(() => new Error('Refresh token is not available'));
    }

    if (!this.refreshRequest$) {
      this.refreshRequest$ = this.http
        .post<ApiResponse<AuthData>>(this.url('/auth/refresh'), { refreshToken })
        .pipe(
          map((response) => response.data),
          tap((data) => this.storeAuthSession(data)),
          catchError((error) => {
            this.expireAuthSession();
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
      Boolean(localStorage.getItem(REFRESH_TOKEN_KEY))
    );
  }

  private storeAuthSession(data: AuthData): void {
    this.setAccessToken(data.tokens.accessToken);
    localStorage.setItem(REFRESH_TOKEN_KEY, data.tokens.refreshToken);
    localStorage.setItem(SESSION_USER_KEY, JSON.stringify(data.user));
    localStorage.setItem(SESSION_MODE_KEY, 'api');
    this.refreshedSession.set(data);
  }

  private expireAuthSession(): void {
    this.setAccessToken(null);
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

    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    if (options.idempotencyKey) {
      headers['Idempotency-Key'] = options.idempotencyKey;
    }

    return new HttpHeaders(headers);
  }
}
