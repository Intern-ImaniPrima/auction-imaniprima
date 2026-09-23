import { TestBed } from '@angular/core/testing';

import { ApiClientService } from './api-client.service';
import { AuthApiService } from './auth-api.service';

describe('AuthApiService', () => {
  let service: AuthApiService;
  let api: jasmine.SpyObj<ApiClientService>;

  beforeEach(() => {
    api = jasmine.createSpyObj<ApiClientService>('ApiClientService', ['post']);
    TestBed.configureTestingModule({
      providers: [AuthApiService, { provide: ApiClientService, useValue: api }],
    });
    service = TestBed.inject(AuthApiService);
  });

  it('requests an email verification delivery', () => {
    service.requestEmailVerification('buyer@imaniprima.local');

    expect(api.post).toHaveBeenCalledOnceWith('/auth/email-verification/request', {
      email: 'buyer@imaniprima.local',
    });
  });

  it('confirms an email verification token', () => {
    service.confirmEmailVerification('verification-token');

    expect(api.post).toHaveBeenCalledOnceWith('/auth/email-verification/confirm', {
      token: 'verification-token',
    });
  });

  it('requests a password reset delivery', () => {
    service.forgotPassword('seller@imaniprima.local');

    expect(api.post).toHaveBeenCalledOnceWith('/auth/password/forgot', {
      email: 'seller@imaniprima.local',
    });
  });

  it('resets a password with the token from the delivery link', () => {
    service.resetPassword('reset-token', 'password-baru');

    expect(api.post).toHaveBeenCalledOnceWith('/auth/password/reset', {
      token: 'reset-token',
      password: 'password-baru',
    });
  });
});
