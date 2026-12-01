import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { AdminAuditState } from './admin-audit-state';
import { AppIcon } from '../../shared/icon/icon';
import { AppModal } from '../../shared/modal/modal';
import { Spinner } from '../../shared/spinner/spinner';

@Component({
  selector: 'app-admin-audit-panel',
  imports: [DatePipe, DecimalPipe, AppIcon, AppModal, Spinner],
  templateUrl: './admin-audit-panel.html',
  styleUrl: './admin-audit-panel.scss',
})
export class AdminAuditPanel {
  readonly vm = inject(AdminAuditState);
}
