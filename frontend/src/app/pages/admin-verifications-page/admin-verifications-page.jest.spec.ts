import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { AdminApiService } from '../../core/admin-api.service';
import { User, VerificationRequest } from '../../core/models';
import { SessionMode, SessionService } from '../../core/session.service';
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

describe('AdminVerificationsPage', () => {
  const objectUrlDescriptors = {
    createObjectURL: Object.getOwnPropertyDescriptor(URL, 'createObjectURL'),
    revokeObjectURL: Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL'),
  };
  let fixture: ComponentFixture<AdminVerificationsPage>;
  let component: AdminVerificationsPage;
  let requests: VerificationRequest[];
  let adminApi: {
    [K in 'downloadVerificationDocument' | 'listVerifications' | 'reviewVerification']: jest.Mock<
      AdminApiService[K]
    >;
  };
  let sessionUser: ReturnType<typeof signal<User>>;
  let sessionMode: ReturnType<typeof signal<SessionMode>>;

  beforeEach(async () => {
    // JSDOM omits these APIs; only this fixture supplies them for the existing spies.
    for (const method of ['createObjectURL', 'revokeObjectURL'] as const) {
      if (!Object.getOwnPropertyDescriptor(URL, method)) {
        Object.defineProperty(URL, method, { configurable: true, value: jest.fn() });
      }
    }
    requests = [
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
    adminApi = {
      downloadVerificationDocument: jest.fn<AdminApiService['downloadVerificationDocument']>(),
      listVerifications: jest.fn<AdminApiService['listVerifications']>(),
      reviewVerification: jest.fn<AdminApiService['reviewVerification']>(),
    };
    adminApi.listVerifications.mockImplementation((options = {}) => {
      const filtered = requests
        .filter((item) => !options.status || item.status === options.status)
        .filter(
          (item) =>
            !options.q || JSON.stringify(item).toLowerCase().includes(options.q.toLowerCase()),
        );
      const page = options.page ?? 1,
        limit = options.limit ?? 20;
      return of({
        items: filtered.slice((page - 1) * limit, page * limit),
        meta: {
          page,
          limit,
          total: filtered.length,
          totalPages: Math.ceil(filtered.length / limit),
        },
      });
    });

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
        { provide: AdminApiService, useValue: adminApi },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminVerificationsPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    jest.restoreAllMocks();
    for (const method of ['createObjectURL', 'revokeObjectURL'] as const) {
      const descriptor = objectUrlDescriptors[method];
      if (descriptor) Object.defineProperty(URL, method, descriptor);
      else Reflect.deleteProperty(URL, method);
    }
  });

  it('loads the review queue and defaults to pending requests', () => {
    expect(adminApi.listVerifications).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, limit: 20 }),
    );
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

  it('returns from a mobile review without losing the selected request', () => {
    const request = component.selectedRequest()!;
    expect(component.mobileReviewOpen()).toBe(false);
    component.selectRequest(request);
    fixture.detectChanges();
    expect(component.mobileReviewOpen()).toBe(true);
    component.closeMobileReview();
    fixture.detectChanges();
    expect(component.mobileReviewOpen()).toBe(false);
    expect(component.selectedRequest()?.id).toBe(request.id);
  });

  it('separates a failed load from an empty verification queue and supports retry', () => {
    adminApi.listVerifications.mockReturnValue(
      throwError(() => new Error('Admin API tidak terhubung.')),
    );

    component.load();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(true);
    expect(component.requests()).toEqual([]);
    expect(fixture.nativeElement.querySelector('.admin-verification-page').classList).toContain(
      'load-failed',
    );
    expect(fixture.nativeElement.textContent).toContain('Antrean verifikasi belum dapat dimuat');

    adminApi.listVerifications.mockReturnValue(
      of({ items: [], meta: { page: 1, limit: 20, total: 0, totalPages: 0 } }),
    );
    (
      fixture.nativeElement.querySelector('.admin-load-failure button') as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(false);
    expect(component.requests()).toEqual([]);
    expect(fixture.nativeElement.textContent).toContain('Tidak ada pengajuan');
  });

  it('opens an authenticated document preview and revokes its object URL when closed', () => {
    const document = new Blob(['verification document'], { type: 'application/pdf' });
    const createObjectUrl = jest
      .spyOn(URL, 'createObjectURL')
      .mockReset()
      .mockReturnValue('blob:http://localhost/verification-preview');
    const revokeObjectUrl = jest.spyOn(URL, 'revokeObjectURL').mockReset();
    adminApi.downloadVerificationDocument.mockReturnValue(of(document));

    component.previewDocument(component.selectedRequest()!);

    expect(adminApi.downloadVerificationDocument).toHaveBeenCalledTimes(1);
    expect(adminApi.downloadVerificationDocument).toHaveBeenCalledWith('verification-1');
    expect(createObjectUrl).toHaveBeenCalledTimes(1);
    expect(createObjectUrl).toHaveBeenCalledWith(document);
    expect(component.documentPreview()?.name).toBe('legal.pdf');
    expect(component.documentPreview()?.mimeType).toBe('application/pdf');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.document-preview-dialog iframe')).toBeNull();
    const download = fixture.nativeElement.querySelector(
      '.document-preview-dialog a',
    ) as HTMLAnchorElement;
    expect(download.download).toBe('legal.pdf');
    expect(download.getAttribute('href')).toBe('blob:http://localhost/verification-preview');

    component.closeDocumentPreview();

    expect(revokeObjectUrl).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:http://localhost/verification-preview');
    expect(component.documentPreview()).toBeNull();
  });

  it('never embeds SVG or HTML as a verification preview', () => {
    jest
      .spyOn(URL, 'createObjectURL')
      .mockReset()
      .mockReturnValue('blob:http://localhost/untrusted-document');
    jest.spyOn(URL, 'revokeObjectURL').mockReset();
    for (const mimeType of ['image/svg+xml', 'text/html']) {
      adminApi.downloadVerificationDocument.mockReturnValue(
        of(new Blob(['untrusted'], { type: mimeType })),
      );
      component.previewDocument(component.selectedRequest()!);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.document-preview-dialog iframe')).toBeNull();
      expect(fixture.nativeElement.querySelector('.document-preview-dialog img')).toBeNull();
      expect(
        fixture.nativeElement.querySelector('.document-preview-dialog a[download]'),
      ).not.toBeNull();
    }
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

    expect(component.accountReviewReady(incompleteRequest)).toBe(false);
    expect(component.applicantReviewReady(incompleteRequest)).toBe(true);
    expect(component.documentIdentityReady(incompleteRequest)).toBe(false);
    expect(component.documentFileReady(incompleteRequest)).toBe(false);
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
    adminApi.reviewVerification.mockReturnValue(of(approvedRequest));
    requests[0] = approvedRequest;
    component.updateReviewNote({
      target: { value: 'Dokumen sesuai.' },
    } as unknown as Event);

    component.beginDecision('APPROVE');
    component.confirmDecision();

    expect(adminApi.reviewVerification).toHaveBeenCalledTimes(1);
    expect(adminApi.reviewVerification).toHaveBeenCalledWith(
      'verification-1',
      'APPROVE',
      'Dokumen sesuai.',
    );
    expect(component.mobileReviewOpen()).toBe(false);
    expect(component.counts().PENDING).toBe(0);
    expect(component.counts().APPROVED).toBe(2);
    expect(component.notice()).toContain('telah disetujui');
    expect(component.pendingDecision()).toBeNull();
  });

  it('filters reviewed history by applicant identity', () => {
    jest.useFakeTimers();
    component.setFilter('ALL');
    component.setSearch({
      target: { value: 'buyer.verified' },
    } as unknown as Event);
    jest.advanceTimersByTime(250);
    jest.useRealTimers();

    expect(component.filteredRequests().map((request) => request.id)).toEqual(['verification-2']);
    expect(component.selectedRequest()?.user?.name).toBe('Buyer Terverifikasi');
  });
});
