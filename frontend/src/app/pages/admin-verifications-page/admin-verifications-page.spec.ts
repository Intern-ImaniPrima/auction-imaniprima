import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { AdminApiService } from '../../core/admin-api.service';
import { PageResult, User, VerificationRequest } from '../../core/models';
import { SessionMode, SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import { AdminVerificationsPage } from './admin-verifications-page';

const admin: User = {
  id: 'admin-verification-1',
  name: 'Admin Verifikasi',
  email: 'admin.verification@imaniprima.local',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['ADMIN'],
};

function verificationRequest(overrides: Partial<VerificationRequest> = {}): VerificationRequest {
  return {
    id: 'verification-1',
    userId: 'seller-1',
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
    reviewerId: null,
    reviewedAt: null,
    createdAt: '2026-07-27T04:00:00.000Z',
    user: {
      id: 'seller-1',
      name: 'Seller Verifikasi',
      email: 'seller.verification@imaniprima.local',
      verificationStatus: 'PENDING',
      status: 'ACTIVE',
    },
    reviewer: null,
    ...overrides,
  };
}

function pageResult(items: VerificationRequest[]): PageResult<VerificationRequest> {
  return {
    items,
    meta: {
      page: 1,
      limit: 100,
      total: items.length,
      totalPages: items.length ? 1 : 0,
    },
  };
}

describe('AdminVerificationsPage', () => {
  let fixture: ComponentFixture<AdminVerificationsPage>;
  let component: AdminVerificationsPage;
  let adminApi: jasmine.SpyObj<AdminApiService>;
  let sessionUser: ReturnType<typeof signal<User>>;
  let sessionMode: ReturnType<typeof signal<SessionMode>>;
  let demoRequests: ReturnType<typeof signal<VerificationRequest[]>>;

  beforeEach(async () => {
    const requests = [
      verificationRequest(),
      verificationRequest({
        id: 'verification-2',
        userId: 'buyer-1',
        status: 'APPROVED',
        documentType: 'PERSONAL_ID',
        documentNumber: '317400000001',
        companyName: null,
        reviewNote: 'Identitas sesuai.',
        reviewedAt: '2026-07-27T05:00:00.000Z',
        user: {
          id: 'buyer-1',
          name: 'Buyer Terverifikasi',
          email: 'buyer.verified@imaniprima.local',
          verificationStatus: 'VERIFIED',
          status: 'ACTIVE',
        },
        reviewer: {
          id: admin.id,
          name: admin.name,
          email: admin.email,
        },
      }),
    ];

    sessionUser = signal({ ...admin });
    sessionMode = signal<SessionMode>('api');
    demoRequests = signal<VerificationRequest[]>(requests);
    adminApi = jasmine.createSpyObj<AdminApiService>('AdminApiService', [
      'downloadVerificationDocument',
      'listVerifications',
      'reviewVerification',
    ]);
    adminApi.listVerifications.and.returnValue(of(pageResult(requests)));

    await TestBed.configureTestingModule({
      imports: [AdminVerificationsPage],
      providers: [
        {
          provide: SessionService,
          useValue: {
            user: sessionUser,
            mode: sessionMode,
          },
        },
        {
          provide: WorkspaceStoreService,
          useValue: {
            verifications: demoRequests,
            approveVerification: jasmine.createSpy('approveVerification'),
            rejectVerification: jasmine.createSpy('rejectVerification'),
          },
        },
        { provide: AdminApiService, useValue: adminApi },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminVerificationsPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('loads the review queue and defaults to pending requests', () => {
    expect(adminApi.listVerifications).toHaveBeenCalledOnceWith({ limit: 100 });
    expect(component.counts()).toEqual({
      ALL: 2,
      PENDING: 1,
      APPROVED: 1,
      REJECTED: 0,
    });
    expect(component.filteredRequests().map((request) => request.id)).toEqual(['verification-1']);
    expect(component.selectedRequest()?.id).toBe('verification-1');
    expect(component.verificationReadyCount(component.selectedRequest()!)).toBe(4);
    expect(component.verificationIssueCount(component.selectedRequest()!)).toBe(0);
    expect(component.verificationSubjectLabel(component.selectedRequest()!)).toBe('Seller');
    expect(component.accountStatusLabel(component.selectedRequest()?.user?.status)).toBe('Aktif');
    expect(fixture.nativeElement.textContent).toContain('Seller Verifikasi');
  });

  it('separates a failed load from an empty verification queue and supports retry', () => {
    adminApi.listVerifications.and.returnValue(
      throwError(() => new Error('Admin API tidak terhubung.')),
    );

    component.load();
    fixture.detectChanges();

    expect(component.loadFailed()).toBeTrue();
    expect(component.requests()).toEqual([]);
    expect(fixture.nativeElement.querySelector('.admin-verification-page').classList).toContain(
      'load-failed',
    );
    expect(fixture.nativeElement.textContent).toContain('Antrean verifikasi belum dapat dimuat');

    adminApi.listVerifications.and.returnValue(of(pageResult([])));
    (
      fixture.nativeElement.querySelector('.admin-load-failure button') as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    expect(component.loadFailed()).toBeFalse();
    expect(component.requests()).toEqual([]);
    expect(fixture.nativeElement.textContent).toContain('Tidak ada pengajuan');
  });

  it('opens an authenticated document preview and revokes its object URL when closed', () => {
    const document = new Blob(['verification document'], { type: 'application/pdf' });
    const createObjectUrl = spyOn(URL, 'createObjectURL').and.returnValue(
      'blob:http://localhost/verification-preview',
    );
    const revokeObjectUrl = spyOn(URL, 'revokeObjectURL');
    adminApi.downloadVerificationDocument.and.returnValue(of(document));

    component.previewDocument(component.selectedRequest()!);

    expect(adminApi.downloadVerificationDocument).toHaveBeenCalledOnceWith('verification-1');
    expect(createObjectUrl).toHaveBeenCalledOnceWith(document);
    expect(component.documentPreview()?.name).toBe('legal.pdf');
    expect(component.documentPreview()?.mimeType).toBe('application/pdf');

    component.closeDocumentPreview();

    expect(revokeObjectUrl).toHaveBeenCalledOnceWith('blob:http://localhost/verification-preview');
    expect(component.documentPreview()).toBeNull();
  });

  it('reports missing account and document evidence in the review checklist', () => {
    const incompleteRequest = verificationRequest({
      companyName: null,
      documentType: 'PERSONAL_ID',
      documentNumber: null,
      documentUrl: '',
      documentOriginalName: null,
      documentMimeType: null,
      documentSizeBytes: null,
      user: {
        id: 'seller-1',
        name: 'Seller Verifikasi',
        email: 'seller.verification@imaniprima.local',
        verificationStatus: 'PENDING',
        status: 'SUSPENDED',
      },
    });

    expect(component.accountReviewReady(incompleteRequest)).toBeFalse();
    expect(component.applicantReviewReady(incompleteRequest)).toBeTrue();
    expect(component.documentIdentityReady(incompleteRequest)).toBeFalse();
    expect(component.documentFileReady(incompleteRequest)).toBeFalse();
    expect(component.verificationReadyCount(incompleteRequest)).toBe(1);
    expect(component.verificationIssueCount(incompleteRequest)).toBe(3);
    expect(component.verificationSubjectLabel(incompleteRequest)).toBe('Buyer');
  });

  it('requires a useful review note before allowing rejection', () => {
    component.beginDecision('REJECT');

    expect(component.pendingDecision()).toBeNull();
    expect(component.reviewError()).toContain('alasan penolakan');

    component.updateReviewNote({
      target: { value: 'Dokumen buram dan nomor tidak dapat dibaca.' },
    } as unknown as Event);
    component.beginDecision('REJECT');

    expect(component.pendingDecision()).toBe('REJECT');
  });

  it('confirms approval and replaces the request with the API result', () => {
    const approvedRequest = verificationRequest({
      status: 'APPROVED',
      reviewNote: 'Dokumen sesuai.',
      reviewedAt: '2026-07-27T06:00:00.000Z',
      reviewerId: admin.id,
      reviewer: {
        id: admin.id,
        name: admin.name,
        email: admin.email,
      },
    });
    adminApi.reviewVerification.and.returnValue(of(approvedRequest));
    component.updateReviewNote({
      target: { value: 'Dokumen sesuai.' },
    } as unknown as Event);

    component.beginDecision('APPROVE');
    component.confirmDecision();

    expect(adminApi.reviewVerification).toHaveBeenCalledOnceWith(
      'verification-1',
      'APPROVE',
      'Dokumen sesuai.',
    );
    expect(component.counts().PENDING).toBe(0);
    expect(component.counts().APPROVED).toBe(2);
    expect(component.notice()).toContain('telah disetujui');
    expect(component.pendingDecision()).toBeNull();
  });

  it('filters reviewed history by applicant identity', () => {
    component.setFilter('ALL');
    component.setSearch({
      target: { value: 'buyer.verified' },
    } as unknown as Event);

    expect(component.filteredRequests().map((request) => request.id)).toEqual(['verification-2']);
    expect(component.selectedRequest()?.user?.name).toBe('Buyer Terverifikasi');
  });
});
