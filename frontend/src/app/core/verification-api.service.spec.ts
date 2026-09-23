import { TestBed } from '@angular/core/testing';

import { ApiClientService } from './api-client.service';
import { VerificationApiService } from './verification-api.service';

describe('VerificationApiService', () => {
  let service: VerificationApiService;
  let api: jasmine.SpyObj<ApiClientService>;

  beforeEach(() => {
    api = jasmine.createSpyObj<ApiClientService>('ApiClientService', ['get', 'getBlob', 'post']);
    TestBed.configureTestingModule({
      providers: [VerificationApiService, { provide: ApiClientService, useValue: api }],
    });
    service = TestBed.inject(VerificationApiService);
  });

  it('loads verification history for the active account', () => {
    service.listMine();

    expect(api.get).toHaveBeenCalledOnceWith('/verifications/me');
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

    const [path, body] = api.post.calls.mostRecent().args as [string, FormData];
    const uploadedDocument = body.get('document') as File;
    expect(path).toBe('/verifications/upload');
    expect(uploadedDocument).toEqual(jasmine.any(File));
    expect(uploadedDocument.name).toBe('legal.pdf');
    expect(uploadedDocument.type).toBe('application/pdf');
    expect(body.get('documentType')).toBe('COMPANY_LEGAL_DOCUMENT');
    expect(body.get('documentNumber')).toBe('NIB-123');
    expect(body.get('companyName')).toBe('PT Imani Prima');
    expect(body.has('submittedNote')).toBeFalse();
  });

  it('downloads a stored document through the authenticated API client', () => {
    service.downloadDocument('verification-1');

    expect(api.getBlob).toHaveBeenCalledOnceWith('/verifications/verification-1/document');
  });
});
