import { Injectable, inject } from '@angular/core';
import { ApiClientService } from './api-client.service';
import { User } from './models';

export interface MfaStatus {
  enabled: boolean;
  required: boolean;
  recoveryCodesRemaining: number;
}
export interface MfaSetup {
  secret: string;
  qrCodeDataUrl: string;
  expiresAt: string;
}
export interface MfaChange {
  enabled: boolean;
  recoveryCodes?: string[];
  user?: User;
}

@Injectable({ providedIn: 'root' })
export class MfaApiService {
  private readonly api = inject(ApiClientService);
  status() {
    return this.api.get<MfaStatus>('/auth/mfa');
  }
  setup(password: string) {
    return this.api.post<MfaSetup>('/auth/mfa/setup', { password });
  }
  confirm(code: string) {
    return this.api.post<MfaChange>('/auth/mfa/confirm', { code });
  }
  change(password: string, code: string, disable: boolean) {
    return this.api.post<MfaChange>(disable ? '/auth/mfa/disable' : '/auth/mfa/recovery-codes', {
      password,
      code,
    });
  }
}
