import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';

import { ApiClientService } from './api-client.service';
import { VerificationApiService } from './verification-api.service';

describe('VerificationApiService', () => {
  let service: VerificationApiService;
  let api: { [K in 'get' | 'getBlob' | 'post']: jest.Mock<ApiClientService[K]> };

  beforeEach(() => {
    api = {
      get: jest.fn<ApiClientService['get']>(),
      getBlob: jest.fn<ApiClientService['getBlob']>(),
      post: jest.fn<ApiClientService['post']>(),
    };
    TestBed.configureTestingModule({
      providers: [VerificationApiService, { provide: ApiClientService, useValue: api }],
    });
    service = TestBed.inject(VerificationApiService);
  });

  it('loads verification history for the active account', () => {
    service.listMine();

    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/verifications/me');
  });

  it('submits a multipart document and omits blank optional fields', () => {
    const document = new File(['legal document'], 'legal.pdf', { type: 'application/pdf' });

    service.submitWithUpload(
      {
        documentType: 'COMPANY_LEGAL_DOCUMENT',
        documentNumber: ' NIB-123 ',
        companyName: ' PT Imani Prima ',
        submittedNote: ' ',
      },
      document,
    );

    const [path, body] = api.post.mock.calls.at(-1)! as [string, FormData];
    const uploadedDocument = body.get('document') as File;
    expect(path).toBe('/verifications/upload');
    expect(uploadedDocument).toEqual(expect.any(File));
    expect(uploadedDocument.name).toBe('legal.pdf');
    expect(uploadedDocument.type).toBe('application/pdf');
    expect(body.get('documentType')).toBe('COMPANY_LEGAL_DOCUMENT');
    expect(body.get('documentNumber')).toBe('NIB-123');
    expect(body.get('companyName')).toBe('PT Imani Prima');
    expect(body.has('submittedNote')).toBe(false);
  });

  it('downloads a stored document through the authenticated API client', () => {
    service.downloadDocument('verification-1');

    expect(api.getBlob).toHaveBeenCalledTimes(1);
    expect(api.getBlob).toHaveBeenCalledWith('/verifications/verification-1/document');
  });
});
