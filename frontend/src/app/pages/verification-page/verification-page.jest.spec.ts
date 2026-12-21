import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { User, VerificationRequest, VerificationStatus } from '../../core/models';
import { SessionService, SessionMode } from '../../core/session.service';
import { VerificationApiService } from '../../core/verification-api.service';
import { VerificationPage } from './verification-page';

const seller: User = {
  id: 'seller-verification-1',
  name: 'Seller Verifikasi',
  email: 'seller.verification@imaniprima.local',
  verificationStatus: 'UNVERIFIED',
  status: 'ACTIVE',
  roles: ['VENDOR'],
};

function verificationRequest(overrides: Partial<VerificationRequest> = {}): VerificationRequest {
  return {
    id: 'verification-1',
    userId: seller.id,
    status: 'PENDING',
    documentType: 'COMPANY_LEGAL_DOCUMENT',
    documentNumber: 'NIB-123456',
    documentUrl: 'storage://verifications/legal.pdf',
    documentOriginalName: 'legal.pdf',
    documentMimeType: 'application/pdf',
    documentSizeBytes: 2048,
    companyName: 'PT Seller Verifikasi',
    submittedNote: 'Dokumen legal perusahaan.',
    reviewNote: null,
    reviewedAt: null,
    createdAt: '2026-07-27T04:00:00.000Z',
    ...overrides,
  };
}

describe('VerificationPage', () => {
  let fixture: ComponentFixture<VerificationPage>;
  let component: VerificationPage;
  let verificationApi: {
    [K in 'downloadDocument' | 'listMine' | 'submitWithUpload']: jest.Mock<
      VerificationApiService[K]
    >;
  };
  let sessionUser: ReturnType<typeof signal<User>>;
  let sessionMode: ReturnType<typeof signal<SessionMode>>;
  let updateVerificationStatus: jest.Mock<SessionService['updateVerificationStatus']>;
  let refreshCurrentUser: jest.Mock;

  beforeEach(async () => {
    sessionUser = signal({ ...seller });
    sessionMode = signal<SessionMode>('api');
    updateVerificationStatus = jest
      .fn<SessionService['updateVerificationStatus']>()
      .mockName('updateVerificationStatus')
      .mockImplementation((status: VerificationStatus) =>
        sessionUser.update((user) => ({ ...user, verificationStatus: status })),
      );
    refreshCurrentUser = jest
      .fn()
      .mockName('refreshCurrentUser')
      .mockImplementation(() => of(sessionUser()));

    verificationApi = {
      downloadDocument: jest.fn<VerificationApiService['downloadDocument']>(),
      listMine: jest.fn<VerificationApiService['listMine']>(),
      submitWithUpload: jest.fn<VerificationApiService['submitWithUpload']>(),
    };
    verificationApi.listMine.mockReturnValue(of([]));

    await TestBed.configureTestingModule({
      imports: [VerificationPage],
      providers: [
        provideRouter([]),
        {
          provide: SessionService,
          useValue: {
            user: sessionUser,
            mode: sessionMode,
            hasRole: (role: string) => sessionUser().roles.includes(role as never),
            refreshCurrentUser,
            updateVerificationStatus,
          },
        },
        { provide: VerificationApiService, useValue: verificationApi },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(VerificationPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('loads the API history and presents a seller KYB workspace', () => {
    expect(verificationApi.listMine).toHaveBeenCalledTimes(1);
    expect(component.verificationKind()).toBe('KYB');
    expect(component.documentOptions().map((option) => option.value)).toContain(
      'COMPANY_LEGAL_DOCUMENT',
    );
    expect(fixture.nativeElement.textContent).toContain('Verifikasi KYB');
  });

  it('validates document type and maximum size before submission', () => {
    component.setFile(new File(['text'], 'document.txt', { type: 'text/plain' }));

    expect(component.selectedFile()).toBeNull();
    expect(component.error()).toBe('Dokumen harus berupa PDF, JPG, atau PNG.');

    const largeDocument = new File(['x'], 'large.pdf', { type: 'application/pdf' });
    Object.defineProperty(largeDocument, 'size', { value: 5 * 1024 * 1024 + 1 });
    component.setFile(largeDocument);

    expect(component.selectedFile()).toBeNull();
    expect(component.error()).toBe('Ukuran dokumen melebihi batas 5 MB.');
  });

  it('uploads a valid seller document and moves the account to pending', () => {
    const document = new File(['legal'], 'legal.pdf', { type: 'application/pdf' });
    const submittedRequest = verificationRequest();
    verificationApi.submitWithUpload.mockReturnValue(of(submittedRequest));
    component.form.setValue({
      documentType: 'COMPANY_LEGAL_DOCUMENT',
      documentNumber: 'NIB-123456',
      companyName: 'PT Seller Verifikasi',
      submittedNote: 'Dokumen legal perusahaan.',
    });
    component.setFile(document);

    component.submit();

    expect(verificationApi.submitWithUpload).toHaveBeenCalledTimes(1);
    expect(verificationApi.submitWithUpload).toHaveBeenCalledWith(
      {
        documentType: 'COMPANY_LEGAL_DOCUMENT',
        documentNumber: 'NIB-123456',
        companyName: 'PT Seller Verifikasi',
        submittedNote: 'Dokumen legal perusahaan.',
      },
      document,
    );
    expect(updateVerificationStatus).toHaveBeenCalledTimes(1);
    expect(updateVerificationStatus).toHaveBeenCalledWith('PENDING');
    expect(component.requests()[0]).toEqual(submittedRequest);
    expect(component.effectiveStatus()).toBe('PENDING');
    expect(component.notice()).toContain('berhasil dikirim');
  });

  it('allows a rejected account to prepare a corrected submission', () => {
    sessionUser.update((user) => ({ ...user, verificationStatus: 'REJECTED' }));
    component.apiRequests.set([
      verificationRequest({
        status: 'REJECTED',
        reviewNote: 'Dokumen tidak terbaca.',
        reviewedAt: '2026-07-27T05:00:00.000Z',
      }),
    ]);
    fixture.detectChanges();

    expect(component.effectiveStatus()).toBe('REJECTED');
    expect(component.canSubmit()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Pengajuan ulang');
    expect(fixture.nativeElement.textContent).toContain('Dokumen tidak terbaca.');
  });

  it('distinguishes a failed history request from an empty history and allows retry', () => {
    verificationApi.listMine.mockReturnValue(
      throwError(() => new Error('Verification API unavailable')),
    );

    component.load();
    fixture.detectChanges();

    expect(component.historyLoadFailed()).toBe(true);
    expect(fixture.nativeElement.querySelector('.history-recovery')?.textContent).toContain(
      'Riwayat belum dapat dimuat',
    );
    expect(fixture.nativeElement.querySelector('.empty-state')).toBeNull();

    verificationApi.listMine.mockReturnValue(of([]));
    const retryButton = fixture.nativeElement.querySelector(
      '.history-recovery button',
    ) as HTMLButtonElement | null;
    retryButton?.click();
    fixture.detectChanges();

    expect(component.historyLoadFailed()).toBe(false);
    expect(fixture.nativeElement.querySelector('.history-recovery')).toBeNull();
    expect(fixture.nativeElement.querySelector('.empty-state')).not.toBeNull();
  });

  it('ignores duplicate submit calls while submission is already in progress', () => {
    component.form.patchValue({
      documentType: 'PERSONAL_ID',
      documentNumber: '3174010101010001',
    });
    component.selectedFile.set(new File(['doc'], 'ktp.pdf', { type: 'application/pdf' }));
    component.submitting.set(true);

    component.submit();
    expect(verificationApi.submitWithUpload).not.toHaveBeenCalled();
  });
});
