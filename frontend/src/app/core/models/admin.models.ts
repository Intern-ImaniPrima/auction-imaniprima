import { User } from './auth.models';
import { OrderStatus, RentalOrderStatus, RoleName } from './common.models';

export interface AdminDashboardSummary {
  orders: {
    auctionOrdersByStatus: Partial<Record<OrderStatus, number>>;
    rentalOrdersByStatus: Partial<Record<RentalOrderStatus, number>>;
  };
  actionQueue?: {
    pendingVerifications: number;
    pendingAssetApprovals: number;
    openAuctions: number;
    pendingAuctionOrders: number;
    pendingRentalOrders: number;
    pendingServiceRequests: number;
    total: number;
  };
}

export interface AuditLog {
  id: string;
  actorId?: string | null;
  actorRole?: RoleName | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  statusCode: number;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
  actor?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus'> | null;
}

export interface AuditLogListOptions {
  action?: string;
  actorId?: string;
  entityType?: string;
  entityId?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export type StorageCleanupNamespace = 'FULFILLMENT_EVIDENCE' | 'LISTINGS' | 'VERIFICATIONS';
export type StorageCleanupMode = 'DELETE' | 'DRY_RUN';
export type StorageCleanupTrigger = 'ADMIN' | 'SCHEDULED';
export type StorageCleanupRunStatus = 'RUNNING' | 'SUCCEEDED' | 'PARTIAL' | 'FAILED';
export type StorageOperationalStatus = 'HEALTHY' | 'WARNING' | 'CRITICAL';
export type StorageAlertSeverity = 'WARNING' | 'CRITICAL';

export interface StorageCleanupRequest {
  namespace: StorageCleanupNamespace;
  minimumAgeHours: number;
  batchSize: number;
}

export interface StorageCleanupResult {
  scanned: number;
  eligible: number;
  orphaned: number;
  planned: number;
  attempted: number;
  deleted: number;
  alreadyMissing: number;
  failed: number;
  deferred: number;
  cutoff: string;
}

export interface StorageCleanupRun {
  id: string;
  namespace: StorageCleanupNamespace;
  mode: StorageCleanupMode;
  trigger: StorageCleanupTrigger;
  status: StorageCleanupRunStatus;
  actorId?: string | null;
  minimumAgeHours: number;
  batchSize: number;
  startedAt: string;
  completedAt?: string | null;
  failureCode?: string | null;
  lease?: {
    heartbeatAt: string;
    expiresAt: string;
  } | null;
  result?: StorageCleanupResult | null;
  actor?: Pick<User, 'id' | 'name' | 'email'> | null;
}

export interface StorageCleanupRunSnapshot {
  id?: string | null;
  mode?: StorageCleanupMode | null;
  trigger?: StorageCleanupTrigger | null;
  status: StorageCleanupRunStatus;
  startedAt: string;
  completedAt?: string | null;
  failureCode?: string | null;
  result?: StorageCleanupResult | null;
}

export interface StorageCleanupHistoryOptions {
  namespace?: StorageCleanupNamespace;
  mode?: StorageCleanupMode;
  trigger?: StorageCleanupTrigger;
  status?: StorageCleanupRunStatus;
  page?: number;
  limit?: number;
}

export interface StorageNamespaceDiagnostics {
  namespace: 'fulfillment-evidence' | 'listings' | 'verifications';
  minimumOrphanAgeHours: number;
  inventory: {
    available: boolean;
    objects: number | null;
    bytes: number | null;
  };
  references: {
    databaseFields: number;
    managedFields: number;
    managedObjects: number;
    duplicateManagedFields: number;
    externalFields: number;
    invalidFields: number;
    missingObjects: number | null;
  };
  orphaned: {
    objects: number | null;
    bytes: number | null;
    eligibleObjects: number | null;
    eligibleBytes: number | null;
  };
  cleanup: {
    status: StorageCleanupRunStatus | 'NEVER_RUN' | 'UNKNOWN';
    currentRunStartedAt?: string | null;
    currentRunLeaseExpiresAt?: string | null;
    lastRun?: StorageCleanupRunSnapshot | null;
  };
}

export interface StorageOperationalAlert {
  code: string;
  severity: StorageAlertSeverity;
  message: string;
  namespace?: 'fulfillment-evidence' | 'listings' | 'verifications';
  count: number;
}

export interface StorageDiagnostics {
  generatedAt: string;
  provider: {
    name: string;
    status: 'ok' | 'error';
    reason?: string | null;
  };
  status: StorageOperationalStatus;
  totals: {
    storedObjects: number | null;
    storedBytes: number | null;
    managedReferences: number;
    externalReferences: number;
    invalidReferences: number;
    missingReferences: number | null;
    orphanObjects: number | null;
    eligibleOrphanObjects: number | null;
  };
  namespaces: {
    'fulfillment-evidence': StorageNamespaceDiagnostics;
    listings: StorageNamespaceDiagnostics;
    verifications: StorageNamespaceDiagnostics;
  };
  alerts: StorageOperationalAlert[];
}
