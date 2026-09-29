import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { User, VerificationRequest, VerificationStatus } from '../../core/models';
import { SessionService, SessionMode } from '../../core/session.service';
import { VerificationApiService } from '../../core/verification-api.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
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
  let verificationApi: jasmine.SpyObj<VerificationApiService>;
  let sessionUser: ReturnType<typeof signal<User>>;
  let sessionMode: ReturnType<typeof signal<SessionMode>>;
  let updateVerificationStatus: jasmine.Spy;
  let refreshCurrentUser: jasmine.Spy;
  let demoRequests: ReturnType<typeof signal<VerificationRequest[]>>;
  let submitDemoVerification: jasmine.Spy;

  beforeEach(async () => {
    sessionUser = signal({ ...seller });
    sessionMode = signal<SessionMode>('api');
    updateVerificationStatus = jasmine
      .createSpy('updateVerificationStatus')
      .and.callFake((status: VerificationStatus) =>
        sessionUser.update((user) => ({ ...user, verificationStatus: status })),
      );
    refreshCurrentUser = jasmine
      .createSpy('refreshCurrentUser')
      .and.callFake(() => of(sessionUser()));
    demoRequests = signal<VerificationRequest[]>([]);
    submitDemoVerification = jasmine.createSpy('submitVerification');

    verificationApi = jasmine.createSpyObj<VerificationApiService>('VerificationApiService', [
      'downloadDocument',
      'listMine',
      'submitWithUpload',
    ]);
    verificationApi.listMine.and.returnValue(of([]));

    await TestBed.configureTestingModule({
      imports: [VerificationPage],
      providers: [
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
        {
          provide: WorkspaceStoreService,
          useValue: {
            verifications: demoRequests,
            submitVerification: submitDemoVerification,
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
    verificationApi.submitWithUpload.and.returnValue(of(submittedRequest));
    component.form.setValue({
      documentType: 'COMPANY_LEGAL_DOCUMENT',
      documentNumber: 'NIB-123456',
      companyName: 'PT Seller Verifikasi',
      submittedNote: 'Dokumen legal perusahaan.',
    });
    component.setFile(document);

    component.submit();

    expect(verificationApi.submitWithUpload).toHaveBeenCalledOnceWith(
      {
        documentType: 'COMPANY_LEGAL_DOCUMENT',
        documentNumber: 'NIB-123456',
        companyName: 'PT Seller Verifikasi',
        submittedNote: 'Dokumen legal perusahaan.',
      },
      document,
    );
    expect(updateVerificationStatus).toHaveBeenCalledOnceWith('PENDING');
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
    expect(component.canSubmit()).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('Pengajuan ulang');
    expect(fixture.nativeElement.textContent).toContain('Dokumen tidak terbaca.');
  });

  it('distinguishes a failed history request from an empty history and allows retry', () => {
    verificationApi.listMine.and.returnValue(
      throwError(() => new Error('Verification API unavailable')),
    );

    component.load();
    fixture.detectChanges();

    expect(component.historyLoadFailed()).toBeTrue();
    expect(fixture.nativeElement.querySelector('.history-recovery')?.textContent).toContain(
      'Riwayat belum dapat dimuat',
    );
    expect(fixture.nativeElement.querySelector('.empty-state')).toBeNull();

    verificationApi.listMine.and.returnValue(of([]));
    const retryButton = fixture.nativeElement.querySelector(
      '.history-recovery button',
    ) as HTMLButtonElement | null;
    retryButton?.click();
    fixture.detectChanges();

    expect(component.historyLoadFailed()).toBeFalse();
    expect(fixture.nativeElement.querySelector('.history-recovery')).toBeNull();
    expect(fixture.nativeElement.querySelector('.empty-state')).not.toBeNull();
  });
});
