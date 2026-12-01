import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';

import { ApiClientService } from './api-client.service';
import { AuthApiService } from './auth-api.service';

describe('AuthApiService', () => {
  let service: AuthApiService;
  let api: { post: jest.Mock<ApiClientService['post']> };

  beforeEach(() => {
    api = { post: jest.fn<ApiClientService['post']>() };
    TestBed.configureTestingModule({
      providers: [AuthApiService, { provide: ApiClientService, useValue: api }],
    });
    service = TestBed.inject(AuthApiService);
  });

  it('requests an email verification delivery', () => {
    api.post.mockReturnValue(of({ sent: true }));
    service.requestEmailVerification('buyer@imaniprima.local').subscribe();
    expect(service.verificationDelivery()).toEqual({
      email: 'buyer@imaniprima.local',
      delivery: { sent: true },
    });

    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/auth/email-verification/request', {
      email: 'buyer@imaniprima.local',
    });
  });

  it('confirms an email verification token', () => {
    service.confirmEmailVerification('verification-token');

    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/auth/email-verification/confirm', {
      token: 'verification-token',
    });
  });

  it('requests a password reset delivery', () => {
    service.forgotPassword('seller@imaniprima.local');

    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/auth/password/forgot', {
      email: 'seller@imaniprima.local',
    });
  });

  it('resets a password with the token from the delivery link', () => {
    service.resetPassword('reset-token', 'password-baru');

    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/auth/password/reset', {
      token: 'reset-token',
      password: 'password-baru',
    });
  });
});
