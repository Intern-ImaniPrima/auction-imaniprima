import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { ApiClientService } from './api-client.service';
import { User } from './models';

export interface AuthDeliveryPreview {
  token: string;
  expiresAt: string;
}

export interface AuthDelivery {
  sent: boolean;
  expiresAt?: string;
  devPreview?: AuthDeliveryPreview;
}

export interface EmailVerificationResult {
  verified: true;
  user: User;
}

export interface PasswordResetResult {
  reset: true;
}

@Injectable({
  providedIn: 'root',
})
export class AuthApiService {
  private readonly api = inject(ApiClientService);

  requestEmailVerification(email: string): Observable<AuthDelivery> {
    return this.api.post<AuthDelivery>('/auth/email-verification/request', { email });
  }

  confirmEmailVerification(token: string): Observable<EmailVerificationResult> {
    return this.api.post<EmailVerificationResult>('/auth/email-verification/confirm', { token });
  }

  forgotPassword(email: string): Observable<AuthDelivery> {
    return this.api.post<AuthDelivery>('/auth/password/forgot', { email });
  }

  resetPassword(token: string, password: string): Observable<PasswordResetResult> {
    return this.api.post<PasswordResetResult>('/auth/password/reset', { token, password });
  }
}
