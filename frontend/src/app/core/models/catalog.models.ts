import { User } from './auth.models';
import {
  AssetStatus,
  AssetType,
  AttributeValueType,
  AvailabilityStatus,
  CapacitySegment,
  CategoryStatus,
  ListingLocationMode,
  ListingTrackingMode,
  MapPoint,
  MarketplaceMode,
  OperatingHours,
  PaymentSimulationMode,
  VerificationStatus,
} from './common.models';

export interface AssetMedia {
  id: string;
  assetId: string;
  url: string;
  thumbnailUrl?: string | null;
  originalName: string;
  sourceMimeType?: string | null;
  sourceSizeBytes?: number | null;
  mimeType: string;
  sizeBytes: number;
  width?: number | null;
  height?: number | null;
  thumbnailSizeBytes?: number | null;
  sortOrder: number;
  createdAt: string;
}

export interface Asset {
  sharedInventory?: boolean;
  trackingMode?: ListingTrackingMode | null;
  /** Owner/Admin detail only. Shared inventory is counted by the server, not by visible map markers. */
  trackingReadiness?: {
    requiredQuantity: number;
    registeredQuantity: number;
    ready: boolean;
  };
  id: string;
  ownerId: string;
  categoryId?: string | null;
  name: string;
  description?: string | null;
  assetType: AssetType;
  status: AssetStatus;
  baseLocation: string;
  /** FIXED: the pin is where the service happens. MOVING: the pin is a base or meeting point. */
  locationMode?: ListingLocationMode;
  mapPoint?: MapPoint | null;
  /** EXACT for the owner and Admin; APPROXIMATE (0.02-degree grid) for everyone else. */
  mapPointPrecision?: 'EXACT' | 'APPROXIMATE' | null;
  defaultPriceAmount?: number | null;
  // Simulated deposit per unit, returned in full when a rental completes.
  depositAmount?: number;
  serviceArea?: string | null;
  capacityValue?: number | null;
  capacityUnit?: string | null;
  /** Interchangeable units in this listing; 1 for single-resource listings. */
  totalQuantity?: number;
  bufferBeforeMinutes?: number;
  bufferAfterMinutes?: number;
  metadata?: Record<string, unknown> | null;
  terms?: string[];
  submittedAt?: string | null;
  reviewerId?: string | null;
  reviewedAt?: string | null;
  reviewNote?: string | null;
  createdAt: string;
  updatedAt?: string;
  owner?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus' | 'status'> | null;
  reviewer?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus' | 'status'> | null;
  category?: Category | null;
  media?: AssetMedia[];
  attributeValues?: ListingAttributeValue[];
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  durationUnit?: string | null;
  // Admin allows Sellers to attach simulated tracking units to listings of this category.
  trackingEnabled?: boolean;
  status: CategoryStatus;
  createdAt?: string;
  updatedAt?: string;
  attributes?: CategoryAttribute[];
}

export interface AttributeType {
  id: string;
  code: string;
  name: string;
  valueType: AttributeValueType;
  description?: string | null;
  configSchema?: Record<string, unknown> | null;
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface CategoryAttribute {
  id: string;
  categoryId?: string;
  attributeTypeId?: string;
  label: string;
  isRequired: boolean;
  isFilterable: boolean;
  isActive?: boolean;
  sortOrder: number;
  options?: Record<string, unknown> | null;
  validation?: Record<string, unknown> | null;
  createdAt?: string;
  updatedAt?: string;
  attributeType?: AttributeType | null;
  usage?: {
    listingValues: number;
    jobRequestValues: number;
    total: number;
  };
}

export interface MarketplaceConfig {
  id: string;
  listingApprovalRequired: boolean;
  sellerKybRequired: boolean;
  buyerKycRequired: boolean;
  buyerKycThresholdAmount: number | null;
  marketplaceMode: MarketplaceMode;
  defaultCurrency: string;
  paymentSimulationMode: PaymentSimulationMode;
  createdAt?: string;
  updatedAt?: string;
}

export interface BookingPolicy {
  paymentSimulationMode?: 'WALLET' | 'MARK_AS_PAID';
  userId: string;
  verificationStatus: VerificationStatus;
  sellerKybRequired: boolean;
  buyerKycRequired: boolean;
  buyerKycThresholdAmount: number | null;
  listingApprovalRequired: boolean;
  defaultCurrency: string;
}

export interface ListingAttributeValue {
  id: string;
  assetId: string;
  categoryAttributeId: string;
  value: unknown;
  normalizedText?: string | null;
  normalizedNumber?: number | null;
  normalizedBoolean?: boolean | null;
  categoryAttribute?: CategoryAttribute | null;
}

export interface Availability {
  operatingHours?: OperatingHours | null;
  id: string;
  assetId: string;
  status: AvailabilityStatus;
  /** Units held by this row: a pooled reservation's booked count, otherwise 1. */
  quantity?: number;
  pooledReservation?: boolean;
  /** Listing pool size, sent with calendar rows of multi-unit listings. */
  totalQuantity?: number;
  /** Remaining units over time inside an AVAILABLE source window of a multi-unit listing. */
  capacitySegments?: CapacitySegment[];
  /** Capacity around usage, including preparation/cleanup when configured. */
  inventorySegments?: CapacitySegment[];
  quantityPeriods?: unknown;
  bufferBeforeMinutes?: number;
  bufferAfterMinutes?: number;
  startAt: string;
  endAt: string;
  priceAmount?: number | null;
  currency: string;
  notes?: string | null;
  createdAt?: string;
  updatedAt?: string;
  asset?: AvailabilityAsset | null;
}

export interface AvailabilityAsset {
  id: string;
  ownerId: string;
  name: string;
  description?: string | null;
  assetType: AssetType;
  status: AssetStatus;
  baseLocation: string;
  locationMode?: ListingLocationMode;
  /** Current category permission and MOVING mode; not a GPS connection or assignment status. */
  trackingEnabled?: boolean;
  serviceArea?: string | null;
  capacityValue?: number | null;
  capacityUnit?: string | null;
  totalQuantity?: number;
  metadata?: Record<string, unknown> | null;
  category?: Category | null;
  media?: AssetMedia[];
  owner?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus'> | null;
}
