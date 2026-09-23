import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { ApiClientService } from './api-client.service';
import { DocumentType, VerificationRequest } from './models';

export interface SubmitVerificationUploadPayload {
  documentType: DocumentType;
  documentNumber?: string;
  companyName?: string;
  submittedNote?: string;
}

@Injectable({
  providedIn: 'root',
})
export class VerificationApiService {
  private readonly api = inject(ApiClientService);

  listMine(): Observable<VerificationRequest[]> {
    return this.api.get<VerificationRequest[]>('/verifications/me');
  }

  submitWithUpload(
    payload: SubmitVerificationUploadPayload,
    document: File,
  ): Observable<VerificationRequest> {
    const body = new FormData();
    body.set('document', document, document.name);
    body.set('documentType', payload.documentType);
    this.setOptionalField(body, 'documentNumber', payload.documentNumber);
    this.setOptionalField(body, 'companyName', payload.companyName);
    this.setOptionalField(body, 'submittedNote', payload.submittedNote);

    return this.api.post<VerificationRequest>('/verifications/upload', body);
  }

  downloadDocument(id: string): Observable<Blob> {
    return this.api.getBlob(`/verifications/${id}/document`);
  }

  private setOptionalField(body: FormData, key: string, value?: string): void {
    const normalizedValue = value?.trim();

    if (normalizedValue) {
      body.set(key, normalizedValue);
    }
  }
}
