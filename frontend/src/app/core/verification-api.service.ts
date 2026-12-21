import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { ApiClientService } from './api-client.service';
import { DocumentType, VerificationRequest } from './models';

export interface SubmitVerificationUploadPayload {
  documentType: DocumentType;
  documentNumber?: string;
  companyName?: string;
  submittedNote?: string;
  attachments?: readonly { type: DocumentType; file: File }[];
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
    for (const attachment of payload.attachments || []) {
      body.append('attachments', attachment.file, attachment.file.name);
      body.append('attachmentTypes', attachment.type);
    }

    return this.api.post<VerificationRequest>('/verifications/upload', body);
  }

  downloadDocument(id: string, attachmentId?: string): Observable<Blob> {
    const documentPath = attachmentId ? `documents/${attachmentId}` : 'document';
    return this.api.getBlob(`/verifications/${id}/${documentPath}`);
  }

  private setOptionalField(body: FormData, key: string, value?: string): void {
    const normalizedValue = value?.trim();

    if (normalizedValue) {
      body.set(key, normalizedValue);
    }
  }
}
