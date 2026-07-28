import { DatePipe } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { LucideCircleCheck, LucideSend, LucideX } from '@lucide/angular';

import { DocumentType } from '../../core/models';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';

@Component({
  selector: 'app-verification-page',
  imports: [DatePipe, ReactiveFormsModule, LucideCircleCheck, LucideSend, LucideX],
  templateUrl: './verification-page.html'
})
export class VerificationPage {
  private readonly fb = inject(FormBuilder);
  readonly session = inject(SessionService);
  readonly store = inject(WorkspaceStoreService);
  readonly canReview = computed(() => this.session.hasRole('ADMIN'));

  readonly form = this.fb.nonNullable.group({
    documentType: ['COMPANY_LEGAL_DOCUMENT' as DocumentType, [Validators.required]],
    documentNumber: ['NIB-0002'],
    documentUrl: ['https://example.com/legal-document.pdf', [Validators.required]],
    companyName: ['PT Vendor Baru'],
    submittedNote: ['Dokumen legal vendor untuk proses onboarding']
  });

  submit(): void {
    if (this.form.invalid) {
      return;
    }

    this.store.submitVerification(this.session.user(), this.form.getRawValue());
    this.form.markAsPristine();
  }
}
