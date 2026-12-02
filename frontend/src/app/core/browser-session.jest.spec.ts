import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { ApiClientService } from './api-client.service';
import { SessionService } from './session.service';
import { AuthData } from './models';
import { environment } from '../../environments/environment';

const auth: AuthData = {
  user: {
    id: 'browser-user',
    name: 'Buyer',
    email: 'buyer@example.test',
    roles: ['BUYER'],
    verificationStatus: 'VERIFIED',
    status: 'ACTIVE',
  },
  tokens: { accessToken: 'memory-access', tokenType: 'Bearer' },
};
const response = (data: unknown) => ({ success: true, message: 'ok', data });
const url = (path: string) => `${environment.apiBaseUrl}${path}`;

describe('Browser session memory and cookie transport', () => {
  let api: ApiClientService, session: SessionService, http: HttpTestingController;
  async function pending(path: string): Promise<TestRequest> {
    for (let attempt = 0; attempt < 100; attempt++) {
      const matching = http.match(url(path));
      if (matching.length) {
        expect(matching.length).toBe(1);
        return matching[0];
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`Missing HTTP request: ${path}`);
  }
  async function login() {
    const result = firstValueFrom(session.login(auth.user.email, 'fixture-password'));
    (await pending('/auth/login')).flush(response(auth));
    await result;
    TestBed.tick();
  }
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('auction_access_token', 'legacy-access');
    localStorage.setItem('auction_refresh_token', 'legacy-refresh');
    localStorage.setItem('auction_session_mode', 'api');
    localStorage.setItem('auction_session_user', JSON.stringify(auth.user));
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(ApiClientService);
    session = TestBed.inject(SessionService);
    http = TestBed.inject(HttpTestingController);
    TestBed.tick();
  });
  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  it('removes legacy JWTs and does not trust a cached user on startup', () => {
    expect(api.getAccessToken()).toBeNull();
    expect(session.mode()).toBe('guest');
    expect(localStorage.getItem('auction_access_token')).toBeNull();
    expect(localStorage.getItem('auction_refresh_token')).toBeNull();
  });
  it('defaults Buyer to the map while keeping Seller and Administrator workspaces', () => {
    for (const [role, home] of [
      ['BUYER', '/peta'],
      ['VENDOR', '/assets'],
      ['ADMIN', '/admin'],
    ] as const) {
      session.user.set({ ...auth.user, roles: [role] });
      expect(session.homeRoute()).toBe(home);
    }
  });
  it('uses an empty credentialed cookie request for reload and shares concurrent restorations', async () => {
    const first = firstValueFrom(session.ensureRestored());
    const second = firstValueFrom(session.ensureRestored());
    const request = await pending('/auth/session');
    expect(request.request.withCredentials).toBe(true);
    expect(request.request.headers.get('X-Session-Transport')).toBe('cookie');
    expect(request.request.body).toEqual({});
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush(response(auth));
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(session.user().id).toBe(auth.user.id);
    expect(api.getAccessToken()).toBe('memory-access');
  });
  it('keeps login credentials out of persistent browser storage', async () => {
    await login();
    expect(session.mode()).toBe('api');
    expect(localStorage.getItem('auction_access_token')).toBeNull();
    expect(localStorage.getItem('auction_refresh_token')).toBeNull();
    expect(JSON.stringify(Object.values(localStorage))).not.toContain('memory-access');
  });
  it('changes the password over the cookie transport with the current bearer token', async () => {
    await login();
    const result = firstValueFrom(session.changePassword('Old-password#1', 'New-password#2'));
    const request = await pending('/auth/password/change');
    expect(request.request.headers.get('X-Session-Transport')).toBe('cookie');
    expect(request.request.headers.get('Authorization')).toBe('Bearer memory-access');
    expect(request.request.withCredentials).toBe(true);
    expect(request.request.body).toEqual({
      currentPassword: 'Old-password#1',
      newPassword: 'New-password#2',
    });
    request.flush(
      response({ ...auth, tokens: { accessToken: 'fresh-access', tokenType: 'Bearer' } }),
    );
    await result;
    expect(api.getAccessToken()).toBe('fresh-access');
    expect(session.mode()).toBe('api');
  });
  it('does not issue an active session for an MFA challenge', async () => {
    const result = firstValueFrom(session.login(auth.user.email, 'fixture-password'));
    (await pending('/auth/login')).flush(response({ mfaRequired: true }));
    expect(await result).toEqual({ mfaRequired: true });
    expect(session.mode()).toBe('guest');
    expect(api.getAccessToken()).toBeNull();
  });
  it('falls back to a guest when the server rejects the cookie', async () => {
    const result = firstValueFrom(session.ensureRestored());
    (await pending('/auth/session')).flush({}, { status: 401, statusText: 'Unauthorized' });
    await result;
    expect(session.mode()).toBe('guest');
    expect(await firstValueFrom(session.ensureRestored())).toBe(true);
    http.expectNone(url('/auth/session'));
  });
  it('skips /auth/session on public routes when no session hint cookie exists', async () => {
    document.cookie = 'auction_session_hint=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    expect(await firstValueFrom(session.ensureRestored({ skipWithoutCookieHint: true }))).toBe(
      true,
    );
    http.expectNone(url('/auth/session'));
    expect(session.mode()).toBe('guest');
  });

  it('resumes /auth/session on public routes when the session hint cookie is present', async () => {
    document.cookie = 'auction_session_hint=1; path=/';
    try {
      const resume = firstValueFrom(session.ensureRestored({ skipWithoutCookieHint: true }));
      (await pending('/auth/session')).flush(response(auth));
      expect(await resume).toBe(true);
      expect(session.mode()).toBe('api');
      expect(api.getAccessToken()).toBe('memory-access');
    } finally {
      document.cookie = 'auction_session_hint=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    }
  });
  it('does not overwrite a newer active session when an older restoration is rejected late', async () => {
    const result = firstValueFrom(session.ensureRestored());
    const request = await pending('/auth/session');
    // A session established elsewhere (for example another tab) while restoration is pending.
    session.user.set(auth.user);
    session.mode.set('api');
    request.flush({}, { status: 401, statusText: 'Unauthorized' });
    expect(await result).toBe(true);
    expect(session.mode()).toBe('api');
    expect(session.user().id).toBe('browser-user');
    expect(session.restorationIssue()).toBeNull();
  });
  it('retains a retryable restoration state for 429 without marking credentials expired', async () => {
    const result = firstValueFrom(session.ensureRestored());
    (await pending('/auth/session')).flush(
      { retryAfterSeconds: 60 },
      { status: 429, statusText: 'Too Many Requests' },
    );
    expect(await result).toBe(false);
    expect(session.restorationIssue()?.message).toContain('dibatasi sementara');
    expect(api.authExpired()).toBe(false);
    expect(await firstValueFrom(session.ensureRestored())).toBe(false);
    http.expectNone(url('/auth/session'));
  });

  it('allows recovery after a transient outage instead of permanently caching a guest decision', async () => {
    const result = firstValueFrom(session.ensureRestored());
    (await pending('/auth/session')).flush({}, { status: 503, statusText: 'Unavailable' });
    expect(await result).toBe(false);
    session.restorationIssue.update((issue) => (issue ? { ...issue, retryAt: 0 } : null));
    const retry = firstValueFrom(session.ensureRestored());
    (await pending('/auth/session')).flush(response(auth));
    expect(await retry).toBe(true);
    expect(session.restorationIssue()).toBeNull();
    expect(session.user().id).toBe(auth.user.id);
  });
  it('rotates once for concurrent protected requests and retries with the new access token', async () => {
    await login();
    const first = firstValueFrom(api.get('/protected/one'));
    const second = firstValueFrom(api.get('/protected/two'));
    http.expectOne(url('/protected/one')).flush({}, { status: 401, statusText: 'Unauthorized' });
    http.expectOne(url('/protected/two')).flush({}, { status: 401, statusText: 'Unauthorized' });
    const refresh = await pending('/auth/refresh');
    expect(refresh.request.body).toEqual({});
    refresh.flush(response({ ...auth, tokens: { ...auth.tokens, accessToken: 'rotated' } }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    for (const path of ['/protected/one', '/protected/two']) {
      const retried = http.expectOne(url(path));
      expect(retried.request.headers.get('Authorization')).toBe('Bearer rotated');
      retried.flush(response({ ok: true }));
    }
    await first;
    await second;
    http.expectNone(url('/auth/refresh'));
  });
  it('does not auto-retry invalid MFA factors through the refresh endpoint', async () => {
    await login();
    const failure = firstValueFrom(api.post('/auth/mfa/confirm', { code: '123456' })).catch(
      (error) => error,
    );
    http.expectOne(url('/auth/mfa/confirm')).flush({}, { status: 401, statusText: 'Unauthorized' });
    expect(await failure).toEqual(expect.objectContaining({ status: 401 }));
    http.expectNone(url('/auth/refresh'));
    expect(session.mode()).toBe('api');
  });
  it('preserves the active session when logout fails on the backend', async () => {
    await login();
    const result = firstValueFrom(session.logout()).catch((error) => error);
    (await pending('/auth/logout')).flush({}, { status: 503, statusText: 'Unavailable' });
    expect((await result).status).toBe(503);
    expect(session.mode()).toBe('api');
    expect(api.getAccessToken()).toBe('memory-access');
  });
  it('clears the in-memory session only after successful logout', async () => {
    await login();
    const result = firstValueFrom(session.logout());
    (await pending('/auth/logout')).flush(response({ revoked: true }));
    await result;
    TestBed.tick();
    expect(session.mode()).toBe('guest');
    expect(api.getAccessToken()).toBeNull();
    expect(localStorage.getItem('auction_session_event')).toMatch(/^logout:/);
  });
  it('does not restore a delayed response after another tab has logged out', async () => {
    const result = firstValueFrom(session.ensureRestored());
    const resume = await pending('/auth/session');
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'auction_session_event', newValue: 'logout:other-tab' }),
    );
    TestBed.tick();
    resume.flush(response(auth));
    await result;
    TestBed.tick();
    expect(api.getAccessToken()).toBeNull();
    expect(session.mode()).toBe('guest');
  });
  it('clears a revoked refresh session instead of retrying endlessly', async () => {
    await login();
    const failure = firstValueFrom(api.get('/protected')).catch((error) => error);
    http.expectOne(url('/protected')).flush({}, { status: 401, statusText: 'Unauthorized' });
    (await pending('/auth/refresh')).flush({}, { status: 401, statusText: 'Unauthorized' });
    expect(await failure).toEqual(expect.objectContaining({ status: 401 }));
    TestBed.tick();
    expect(api.getAccessToken()).toBeNull();
    expect(session.mode()).toBe('guest');
  });
  it('does not replay a previous account mutation after an account switch', async () => {
    await login();
    const failed = firstValueFrom(api.post('/payments', { orderId: 'old-account-order' })).catch(
      (error) => error,
    );
    const request = http.expectOne(url('/payments'));
    api.clearSession();
    api.setAccessToken('other-account-access');
    request.flush({}, { status: 401, statusText: 'Unauthorized' });
    expect(await failed).toEqual(expect.objectContaining({ status: 409 }));
    http.expectNone(url('/auth/refresh'));
    http.expectNone(url('/payments'));
    expect(api.getAccessToken()).toBe('other-account-access');
  });
  it('drops delayed protected responses when the account has changed', async () => {
    await login();
    const failed = firstValueFrom(api.get('/private-data')).catch((error) => error);
    const request = http.expectOne(url('/private-data'));
    api.clearSession();
    request.flush(response({ private: 'old-account-data' }));
    expect(await failed).toEqual(expect.objectContaining({ status: 409 }));
  });
  it('recovers document downloads without changing their response type', async () => {
    await login();
    const result = firstValueFrom(api.getBlob('/document'));
    http.expectOne(url('/document')).flush(new Blob(), { status: 401, statusText: 'Unauthorized' });
    (await pending('/auth/refresh')).flush(response(auth));
    await new Promise((resolve) => setTimeout(resolve, 10));
    const download = http.expectOne(url('/document'));
    expect(download.request.responseType).toBe('blob');
    download.flush(new Blob(['safe-document']));
    const document = await result;
    expect(document).toBeInstanceOf(Blob);
    // FileReader preserves the browser Blob/File realm used by the HTTP test backend.
    const contents = new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(document);
    });
    expect(await contents).toBe('safe-document');
  });
  it('clears tokens, cached roles and tab state after confirmed credential revocation', async () => {
    await login();
    session.clearLocalSession();
    TestBed.tick();
    expect(session.mode()).toBe('guest');
    expect(session.user().roles).toEqual([]);
    expect(api.getAccessToken()).toBeNull();
    for (const key of [
      'auction_access_token',
      'auction_refresh_token',
      'auction_session_user',
      'auction_session_mode',
    ]) {
      expect(localStorage.getItem(key)).toBeNull();
    }
    expect(localStorage.getItem('auction_session_event')).toMatch(/^logout:/);
    expect(await firstValueFrom(session.ensureRestored())).toBe(true);
    http.expectNone(url('/auth/session'));
    http.expectNone(url('/auth/logout'));
  });

  it('rejects an old account response after clearing the local session', async () => {
    await login();
    const result = firstValueFrom(api.get('/private-data')).catch((error) => error);
    const pending = http.expectOne(url('/private-data'));
    session.clearLocalSession();
    pending.flush(response({ secret: 'old-account-fixture' }));
    expect(await result).toEqual(expect.objectContaining({ status: 409 }));
    expect(session.mode()).toBe('guest');
  });

  it('only applies security updates to the active authenticated account', async () => {
    await login();
    session.updateSecurityUser({ ...auth.user, id: 'other-account', mfaEnabled: true });
    expect(session.user().id).toBe(auth.user.id);
    expect(session.user().mfaEnabled).toBeUndefined();
    session.updateSecurityUser({ ...auth.user, mfaEnabled: true });
    expect(session.user().mfaEnabled).toBe(true);
    session.clearLocalSession();
    session.updateSecurityUser({ ...auth.user, mfaEnabled: true });
    expect(session.user().id).toBe('guest');
    expect(localStorage.getItem('auction_session_user')).toBeNull();
  });

  it('preserves payment idempotency keys across session recovery', async () => {
    await login();
    const result = firstValueFrom(
      api.post('/payments', { orderId: 'order-fixture' }, { idempotencyKey: 'stable-key' }),
    );
    http.expectOne(url('/payments')).flush({}, { status: 401, statusText: 'Unauthorized' });
    (await pending('/auth/refresh')).flush(response(auth));
    await new Promise((resolve) => setTimeout(resolve, 10));
    const retried = http.expectOne(url('/payments'));
    expect(retried.request.headers.get('Idempotency-Key')).toBe('stable-key');
    expect(retried.request.body).toEqual({ orderId: 'order-fixture' });
    retried.flush(response({ paid: true }));
    await result;
  });
});
