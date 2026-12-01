import { DatePipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { AppIcon } from '../../shared/icon/icon';
import { AppModal } from '../../shared/modal/modal';
import { AdminStorageOperations } from './admin-storage-operations';
@Component({
  selector: 'app-admin-storage-panel',
  imports: [DatePipe, AppIcon, AppModal],
  templateUrl: './admin-storage-panel.html',
  styleUrls: ['./admin-operations-storage.scss', './admin-storage-panel.scss'],
})
export class AdminStoragePanel {
  readonly vm = inject(AdminStorageOperations);
}
