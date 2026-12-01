import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription } from 'rxjs';
import { AdminApiService } from '../../core/admin-api.service';
import { AuditLog, AuditLogListOptions, PageResult } from '../../core/models';
import { SessionService } from '../../core/session.service';
import {
  ADMIN_AUDIT_ENTITY_TYPES,
  auditActivitySummary,
  auditActivityTitle,
  auditActorLabel,
  auditCodeLabel,
  auditEntityLabel,
  auditLogOptions,
  auditMetadataValue,
  auditResultLabel,
  auditRoleLabel,
  auditStatusClass,
  formatAuditMetadata,
} from './admin-audit-read-model';

const AUDIT_LOG_LIMIT = 20;
@Injectable()
export class AdminAuditState {
  private readonly adminApi = inject(AdminApiService);
  private readonly session = inject(SessionService);
  private readonly destroyRef = inject(DestroyRef);
  private listRequest?: Subscription;
  private detailRequest?: Subscription;
  readonly isAdmin = computed(() => this.session.user().roles.includes('ADMIN'));

  readonly auditLoading = signal(false);

  readonly auditLoaded = signal(false);

  readonly auditError = signal<string | null>(null);

  readonly auditLogs = signal<AuditLog[]>([]);

  readonly auditMeta = signal<PageResult<AuditLog>['meta']>({
    page: 1,
    limit: AUDIT_LOG_LIMIT,
    total: 0,
    totalPages: 0,
  });

  readonly auditActionFilter = signal('');

  readonly auditEntityTypeFilter = signal('');

  readonly auditActorIdFilter = signal('');

  readonly auditEntityIdFilter = signal('');

  readonly auditFromDate = signal('');

  readonly auditToDate = signal('');

  readonly selectedAuditLog = signal<AuditLog | null>(null);

  readonly auditDetailLoading = signal(false);

  readonly auditDetailError = signal<string | null>(null);

  readonly auditEntityTypes = ADMIN_AUDIT_ENTITY_TYPES;

  readonly auditVisibleSuccessCount = computed(
    () =>
      this.auditLogs().filter((auditLog) => auditLog.statusCode >= 200 && auditLog.statusCode < 300)
        .length,
  );

  readonly auditVisibleIssueCount = computed(
    () => this.auditLogs().filter((auditLog) => auditLog.statusCode >= 400).length,
  );

  readonly auditActiveFilterCount = computed(
    () =>
      [
        this.auditActionFilter(),
        this.auditEntityTypeFilter(),
        this.auditActorIdFilter(),
        this.auditEntityIdFilter(),
        this.auditFromDate(),
        this.auditToDate(),
      ].filter((value) => value.trim()).length,
  );

  loadAuditLogs(): void {
    this.listRequest?.unsubscribe();
    this.auditLoading.set(false);
    if (!this.isAdmin()) {
      this.auditLogs.set([]);
      this.auditLoaded.set(true);
      this.auditError.set(null);
      return;
    }

    if (this.auditFromDate() && this.auditToDate() && this.auditFromDate() > this.auditToDate()) {
      this.auditError.set('Tanggal mulai tidak boleh melewati tanggal selesai.');
      return;
    }

    this.auditLoading.set(true);
    this.auditError.set(null);
    const actorId = this.session.user().id;
    this.listRequest = this.adminApi
      .listAuditLogs(this.auditLogOptions())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          if (!this.isAdmin() || this.session.user().id !== actorId) return;
          this.auditLogs.set(result.items);
          this.auditMeta.set(result.meta);
          this.auditLoaded.set(true);
          this.auditLoading.set(false);
        },
        error: () => {
          if (!this.isAdmin() || this.session.user().id !== actorId) return;
          this.auditError.set('Riwayat aktivitas tidak dapat dimuat dari backend.');
          this.auditLoaded.set(true);
          this.auditLoading.set(false);
        },
      });
  }

  updateAuditActionFilter(event: Event): void {
    this.auditActionFilter.set((event.target as HTMLInputElement).value);
  }

  updateAuditEntityTypeFilter(event: Event): void {
    this.auditEntityTypeFilter.set((event.target as HTMLSelectElement).value);
  }

  updateAuditActorIdFilter(event: Event): void {
    this.auditActorIdFilter.set((event.target as HTMLInputElement).value);
  }

  updateAuditEntityIdFilter(event: Event): void {
    this.auditEntityIdFilter.set((event.target as HTMLInputElement).value);
  }

  updateAuditFromDate(event: Event): void {
    this.auditFromDate.set((event.target as HTMLInputElement).value);
  }

  updateAuditToDate(event: Event): void {
    this.auditToDate.set((event.target as HTMLInputElement).value);
  }

  applyAuditFilters(): void {
    this.auditMeta.update((meta) => ({ ...meta, page: 1 }));
    this.loadAuditLogs();
  }

  resetAuditFilters(): void {
    this.auditActionFilter.set('');
    this.auditEntityTypeFilter.set('');
    this.auditActorIdFilter.set('');
    this.auditEntityIdFilter.set('');
    this.auditFromDate.set('');
    this.auditToDate.set('');
    this.auditMeta.update((meta) => ({ ...meta, page: 1 }));
    this.loadAuditLogs();
  }

  previousAuditPage(): void {
    const page = this.auditMeta().page;
    if (page <= 1 || this.auditLoading()) return;

    this.auditMeta.update((meta) => ({ ...meta, page: page - 1 }));
    this.loadAuditLogs();
  }

  nextAuditPage(): void {
    const meta = this.auditMeta();
    if (meta.page >= meta.totalPages || this.auditLoading()) return;

    this.auditMeta.update((current) => ({ ...current, page: current.page + 1 }));
    this.loadAuditLogs();
  }

  openAuditDetail(auditLog: AuditLog): void {
    this.detailRequest?.unsubscribe();
    if (!this.isAdmin()) return;
    this.selectedAuditLog.set(auditLog);
    this.auditDetailError.set(null);

    this.auditDetailLoading.set(true);
    const actorId = this.session.user().id;
    this.detailRequest = this.adminApi
      .getAuditLog(auditLog.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (detail) => {
          if (!this.isAdmin() || this.session.user().id !== actorId) return;
          this.selectedAuditLog.set(detail);
          this.auditDetailLoading.set(false);
        },
        error: () => {
          if (!this.isAdmin() || this.session.user().id !== actorId) return;
          this.auditDetailError.set('Detail audit tidak dapat diperbarui dari backend.');
          this.auditDetailLoading.set(false);
        },
      });
  }

  closeAuditDetail(): void {
    this.detailRequest?.unsubscribe();
    this.auditDetailLoading.set(false);
    this.selectedAuditLog.set(null);
    this.auditDetailError.set(null);
  }

  readonly auditActorLabel = auditActorLabel;

  readonly auditRoleLabel = auditRoleLabel;

  readonly auditActivityTitle = auditActivityTitle;

  readonly auditEntityLabel = auditEntityLabel;

  readonly auditActivitySummary = auditActivitySummary;

  readonly auditCodeLabel = auditCodeLabel;

  readonly auditResultLabel = auditResultLabel;

  readonly auditStatusClass = auditStatusClass;

  readonly auditMetadataValue = auditMetadataValue;

  readonly formatAuditMetadata = formatAuditMetadata;

  private auditLogOptions(): AuditLogListOptions {
    return auditLogOptions({
      action: this.auditActionFilter(),
      entityType: this.auditEntityTypeFilter(),
      actorId: this.auditActorIdFilter(),
      entityId: this.auditEntityIdFilter(),
      from: this.auditFromDate(),
      to: this.auditToDate(),
      page: this.auditMeta().page,
      limit: AUDIT_LOG_LIMIT,
    });
  }
}
