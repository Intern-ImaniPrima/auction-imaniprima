import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { ApiClientService } from './api-client.service';
import { MfaApiService } from './mfa-api.service';

interface MfaRequest {
  name: string;
  method: 'GET' | 'POST';
  path: string;
  body: unknown;
  response: unknown;
  call: (service: MfaApiService) => Observable<unknown>;
}
const password = 'public-unit-passphrase';
const factor = '123456';
const requests: MfaRequest[] = [
  {
    name: 'status',
    method: 'GET',
    path: '/auth/mfa',
    body: null,
    response: { enabled: true, required: true, recoveryCodesRemaining: 2 },
    call: (service) => service.status(),
  },
  {
    name: 'setup',
    method: 'POST',
    path: '/auth/mfa/setup',
    body: { password },
    response: {
      secret: 'public-setup-fixture',
      qrCodeDataUrl: '',
      expiresAt: '2030-01-01T00:00:00Z',
    },
    call: (service) => service.setup(password),
  },
  {
    name: 'confirm',
    method: 'POST',
    path: '/auth/mfa/confirm',
    body: { code: factor },
    response: { enabled: true, recoveryCodes: ['public-recovery-fixture'] },
    call: (service) => service.confirm(factor),
  },
  {
    name: 'regenerate',
    method: 'POST',
    path: '/auth/mfa/recovery-codes',
    body: { password, code: factor },
    response: { enabled: true, recoveryCodes: ['public-new-recovery-fixture'] },
    call: (service) => service.change(password, factor, false),
  },
  {
    name: 'disable',
    method: 'POST',
    path: '/auth/mfa/disable',
    body: { password, code: factor },
    response: { enabled: false },
    call: (service) => service.change(password, factor, true),
  },
];

describe('MfaApiService HTTP contract', () => {
  let service: MfaApiService;
  let http: HttpTestingController;
  let api: ApiClientService;
  const url = (path: string) => `${environment.apiBaseUrl}${path}`;
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(MfaApiService);
    api = TestBed.inject(ApiClientService);
    http = TestBed.inject(HttpTestingController);
    api.setAccessToken('nonsecret-mfa-fixture');
  });
  afterEach(() => {
    http.verify();
    localStorage.clear();
  });
  for (const scenario of requests) {
    it(`sends the authenticated ${scenario.name} contract without persisting credentials`, () => {
      const values: unknown[] = [];
      scenario.call(service).subscribe((value) => values.push(value));
      const request = http.expectOne(url(scenario.path));
      expect(request.request.method).toBe(scenario.method);
      expect(request.request.body).toEqual(scenario.body);
      expect(request.request.withCredentials).toBe(true);
      expect(request.request.headers.get('Authorization')).toBe('Bearer nonsecret-mfa-fixture');
      expect(request.request.urlWithParams).toBe(url(scenario.path));
      request.flush({ success: true, message: 'Fixture', data: scenario.response });
      expect(values).toEqual([scenario.response]);
      expect(localStorage.length).toBe(0);
    });
    for (const status of [401, 429, 503]) {
      it(`propagates ${status} for ${scenario.name} without refresh or replay`, () => {
        const values: unknown[] = [];
        const failures: HttpErrorResponse[] = [];
        scenario.call(service).subscribe({
          next: (value) => values.push(value),
          error: (error) => failures.push(error),
        });
        http
          .expectOne(url(scenario.path))
          .flush(
            { success: false, message: 'Private backend fixture detail' },
            { status, statusText: 'Rejected' },
          );
        expect(values).toEqual([]);
        expect(failures).toHaveLength(1);
        expect(failures[0].status).toBe(status);
        expect(api.getAccessToken()).toBe('nonsecret-mfa-fixture');
        expect(localStorage.length).toBe(0);
        http.expectNone(url('/auth/refresh'));
        http.expectNone(url(scenario.path));
      });
    }
  }
});
