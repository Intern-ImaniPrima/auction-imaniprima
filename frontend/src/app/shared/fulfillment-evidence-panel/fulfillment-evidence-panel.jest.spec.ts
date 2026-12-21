import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { FulfillmentEvidence, User } from '../../core/models';
import { OperationsApiService } from '../../core/operations-api.service';
import { SessionService } from '../../core/session.service';
import { FulfillmentEvidencePanel } from './fulfillment-evidence-panel';

const SELLER: User = {
  id: 'seller-1',
  name: 'Seller Operasional',
  email: 'seller@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['VENDOR'],
};

const EVIDENCE: FulfillmentEvidence = {
  id: 'evidence-1',
  targetType: 'AUCTION_ORDER',
  orderId: 'order-1',
  rentalOrderId: null,
  uploaderId: SELLER.id,
  originalName: 'serah-terima.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  note: 'Dokumen serah terima telah ditandatangani.',
  createdAt: '2026-08-12T08:00:00.000Z',
  uploader: { id: SELLER.id, name: SELLER.name, email: SELLER.email },
};

describe('FulfillmentEvidencePanel', () => {
  let fixture: ComponentFixture<FulfillmentEvidencePanel>;
  let operationsApi: {
    [
      K in
        | 'downloadOrderEvidence'
        | 'downloadRentalEvidence'
        | 'removeOrderEvidence'
        | 'removeRentalEvidence'
        | 'uploadOrderEvidence'
        | 'uploadRentalEvidence'
    ]: jest.Mock<OperationsApiService[K]>;
  };
  const sessionUser = signal(SELLER);

  beforeEach(async () => {
    operationsApi = {
      downloadOrderEvidence: jest.fn<OperationsApiService['downloadOrderEvidence']>(),
      downloadRentalEvidence: jest.fn<OperationsApiService['downloadRentalEvidence']>(),
      removeOrderEvidence: jest.fn<OperationsApiService['removeOrderEvidence']>(),
      removeRentalEvidence: jest.fn<OperationsApiService['removeRentalEvidence']>(),
      uploadOrderEvidence: jest.fn<OperationsApiService['uploadOrderEvidence']>(),
      uploadRentalEvidence: jest.fn<OperationsApiService['uploadRentalEvidence']>(),
    };
    operationsApi.uploadOrderEvidence.mockReturnValue(of(EVIDENCE));
    operationsApi.removeOrderEvidence.mockReturnValue(of(EVIDENCE));

    await TestBed.configureTestingModule({
      imports: [FulfillmentEvidencePanel],
      providers: [
        { provide: OperationsApiService, useValue: operationsApi },
        {
          provide: SessionService,
          useValue: {
            user: sessionUser,
            mode: signal<'api'>('api'),
            hasRole: (role: string) => sessionUser().roles.includes(role as never),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(FulfillmentEvidencePanel);
    fixture.componentRef.setInput('targetType', 'AUCTION_ORDER');
    fixture.componentRef.setInput('targetId', 'order-1');
    fixture.componentRef.setInput('evidence', []);
    fixture.componentRef.setInput('canManage', true);
    fixture.componentRef.setInput('immutable', false);
    fixture.detectChanges();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('uploads a selected file and emits the updated evidence list', () => {
    const file = new File(['%PDF-1.7\nproof'], 'serah-terima.pdf', {
      type: 'application/pdf',
    });
    const changed = jest.spyOn(fixture.componentInstance.evidenceChanged, 'emit').mockReset();
    const fileInput = document.createElement('input');
    Object.defineProperty(fileInput, 'files', {
      value: { item: () => file },
    });

    fixture.componentInstance.selectFile({ target: fileInput } as unknown as Event);
    fixture.componentInstance.noteControl.setValue('Dokumen serah terima telah ditandatangani.');
    fixture.componentInstance.upload();

    expect(operationsApi.uploadOrderEvidence).toHaveBeenCalledTimes(1);
    expect(operationsApi.uploadOrderEvidence).toHaveBeenCalledWith(
      'order-1',
      file,
      'Dokumen serah terima telah ditandatangani.',
    );
    expect(changed).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledWith([EVIDENCE]);
    expect(fixture.componentInstance.items()).toEqual([EVIDENCE]);
  });

  it('renders evidence metadata and allows its uploader to request removal', () => {
    fixture.componentRef.setInput('evidence', [EVIDENCE]);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('serah-terima.pdf');
    expect(fixture.nativeElement.textContent).toContain(
      'Dokumen serah terima telah ditandatangani.',
    );
    expect(
      fixture.nativeElement.querySelector('[aria-label="Hapus serah-terima.pdf"]'),
    ).not.toBeNull();
  });

  it('keeps evidence read-only after the transaction leaves fulfillment', () => {
    fixture.componentRef.setInput('evidence', [EVIDENCE]);
    fixture.componentRef.setInput('canManage', false);
    fixture.componentRef.setInput('immutable', true);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.upload-area')).toBeNull();
    expect(fixture.nativeElement.querySelector('[aria-label="Hapus serah-terima.pdf"]')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Bukti telah dikunci');
  });

  it('rejects a file type outside the supported evidence formats', () => {
    const file = new File(['plain text'], 'catatan.txt', { type: 'text/plain' });
    const fileInput = document.createElement('input');
    Object.defineProperty(fileInput, 'files', {
      value: { item: () => file },
    });

    fixture.componentInstance.selectFile({ target: fileInput } as unknown as Event);

    expect(fixture.componentInstance.selectedFile()).toBeNull();
    expect(fixture.componentInstance.error()).toBe('Gunakan file PDF, JPG, PNG, atau WebP.');
  });

  it('sanitizes raw transport errors instead of exposing internal message details', () => {
    operationsApi.uploadOrderEvidence.mockReturnValue(
      throwError(() => new Error('Http failure response for http://localhost:3000/api/internal')),
    );
    const file = new File(['content'], 'serah-terima.pdf', { type: 'application/pdf' });
    const fileInput = document.createElement('input');
    Object.defineProperty(fileInput, 'files', {
      value: { item: () => file },
    });

    fixture.componentInstance.selectFile({ target: fileInput } as unknown as Event);
    fixture.componentInstance.upload();

    expect(fixture.componentInstance.error()).toBe('File bukti belum berhasil diunggah.');
    expect(fixture.componentInstance.error()).not.toContain('localhost');
  });
});
