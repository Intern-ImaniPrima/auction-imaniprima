import { Bid, ServiceRequestSummary } from './auction.models';
import { User } from './auth.models';
import { Availability, AvailabilityAsset } from './catalog.models';
import {
  AssetStatus,
  AssetType,
  AttributeValueType,
  AuctionStatus,
  AuctionType,
  BidStatus,
  CategoryStatus,
  ListingLocationMode,
  ListingTrackingMode,
  MapPoint,
  OrderStatus,
  OrderType,
  PaymentTargetType,
  RentalOrderStatus,
  ServiceRequestStatus,
} from './common.models';

export interface SpecificationSnapshotCategory {
  id: string;
  name: string;
  slug: string;
  durationUnit?: string | null;
  status: CategoryStatus;
}

export interface SpecificationSnapshotAttribute {
  categoryAttributeId: string;
  label: string;
  isRequired: boolean;
  isFilterable: boolean;
  isActive: boolean;
  sortOrder: number;
  options?: unknown;
  validation?: unknown;
  attributeType?: {
    id: string;
    code: string;
    name: string;
    valueType: AttributeValueType;
  } | null;
  value: unknown;
}

export interface SpecificationSnapshotListing {
  trackingMode?: ListingTrackingMode | null;
  id: string;
  categoryId?: string | null;
  name: string;
  description?: string | null;
  assetType: AssetType;
  status: AssetStatus;
  baseLocation: string;
  /** Absent on snapshots taken before location modes existed; do not read that as FIXED. */
  locationMode?: ListingLocationMode;
  mapPoint?: MapPoint | null;
  mapPointPrecision?: 'EXACT' | 'APPROXIMATE' | null;
  serviceArea?: string | null;
  capacityValue?: number | null;
  capacityUnit?: string | null;
  totalQuantity?: number;
  metadata?: Record<string, unknown> | null;
  category?: SpecificationSnapshotCategory | null;
  attributes: SpecificationSnapshotAttribute[];
}

export interface SpecificationSnapshotRequest {
  id: string;
  categoryId?: string | null;
  requestType: AssetType;
  title: string;
  description?: string | null;
  originLocation?: string | null;
  destinationLocation?: string | null;
  startAt: string;
  endAt: string;
  maxBudget?: number | null;
  quantity?: number;
  maxQuantity?: number | null;
  currency: string;
  status: ServiceRequestStatus;
  metadata?: Record<string, unknown> | null;
  category?: SpecificationSnapshotCategory | null;
  attributes: SpecificationSnapshotAttribute[];
}

export interface SpecificationSnapshotAvailability {
  id: string;
  assetId: string;
  quantity?: number;
  startAt: string;
  endAt: string;
  priceAmount?: number | null;
  currency: string;
  notes?: string | null;
}

export interface OrderSpecificationSnapshot {
  usageAddress?: import('../region-address').RegionAddress;
  version: number;
  capturedAt: string;
  listing?: SpecificationSnapshotListing | null;
  request?: SpecificationSnapshotRequest | null;
  availability?: SpecificationSnapshotAvailability | null;
  offer?: NonNullable<Bid['offerSnapshot']> & {
    notes?: string | null;
    startAt?: string;
    endAt?: string;
  };
}

export interface FulfillmentEvidence {
  id: string;
  targetType: PaymentTargetType;
  orderId?: string | null;
  rentalOrderId?: string | null;
  uploaderId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  note?: string | null;
  createdAt: string;
  uploader?: Pick<User, 'id' | 'name' | 'email'> | null;
}

export interface OrderTimelineEvent {
  id: string;
  targetType: 'AUCTION_ORDER' | 'RENTAL_ORDER';
  orderId?: string | null;
  rentalOrderId?: string | null;
  actorId?: string | null;
  eventType: string;
  fromStatus?: string | null;
  toStatus?: string | null;
  title: string;
  message?: string | null;
  metadata?: Record<string, unknown> | null;
  occurredAt: string;
  createdAt: string;
  actor?: Pick<User, 'id' | 'name' | 'email'> | null;
}

export interface Order {
  trackingMode?: ListingTrackingMode | null;
  /** Set when this order is one Seller's share of a multi-Seller allocation. */
  orderGroupId?: string | null;
  /** Simulated deposit charged with the price and returned in full on completion. */
  depositAmount?: number;
  depositRefundedAt?: string | null;
  sellerAcknowledgedAt?: string | null;
  sellerAcknowledgementNote?: string | null;
  id: string;
  orderType: OrderType;
  auctionId: string;
  winningBidId: string;
  buyerId: string;
  vendorId: string;
  assetId?: string | null;
  availabilityId?: string | null;
  serviceRequestId?: string | null;
  bookingStartAt?: string | null;
  bookingEndAt?: string | null;
  unitPriceAmount?: number | null;
  durationUnit?: string | null;
  billableUnits?: number | null;
  quantity?: number;
  amount: number;
  currency: string;
  status: OrderStatus;
  notes?: string | null;
  specificationSnapshot?: OrderSpecificationSnapshot | null;
  paymentExpiresAt?: string | null;
  confirmedAt?: string | null;
  cancelledAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
  updatedAt?: string;
  buyer?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus'> | null;
  vendor?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus'> | null;
  asset?: AvailabilityAsset | null;
  availability?: Availability | null;
  auction?: {
    id: string;
    title: string;
    auctionType: AuctionType;
    status: AuctionStatus;
    startAt: string;
    endAt: string;
  } | null;
  winningBid?: {
    id: string;
    bidderId: string;
    amount: number;
    currency: string;
    status: BidStatus;
    submittedAt: string;
  } | null;
  serviceRequest?: ServiceRequestSummary | null;
  timeline?: OrderTimelineEvent[];
  fulfillmentEvidence?: FulfillmentEvidence[];
}

export interface RentalOrder {
  trackingMode?: ListingTrackingMode | null;
  id: string;
  buyerId: string;
  vendorId: string;
  assetId: string;
  availabilityId: string;
  bookingStartAt?: string | null;
  bookingEndAt?: string | null;
  unitPriceAmount?: number | null;
  durationUnit?: string | null;
  billableUnits?: number | null;
  quantity?: number;
  priceAmount: number;
  // Simulated deposit charged with the rent; depositRefundedAt is set once it is returned.
  depositAmount?: number;
  depositRefundedAt?: string | null;
  currency: string;
  status: RentalOrderStatus;
  sellerAcknowledgedAt?: string | null;
  sellerAcknowledgementNote?: string | null;
  notes?: string | null;
  specificationSnapshot?: OrderSpecificationSnapshot | null;
  paymentExpiresAt?: string | null;
  confirmedAt?: string | null;
  cancelledAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
  updatedAt?: string;
  buyer?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus'> | null;
  vendor?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus'> | null;
  asset?: AvailabilityAsset | null;
  availability?: Availability | null;
  timeline?: OrderTimelineEvent[];
  fulfillmentEvidence?: FulfillmentEvidence[];
}

export type RentalChangeStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'WITHDRAWN';

// A proposed new schedule for a paid rental; the order changes only once the other party accepts.
export interface RentalChangeRequest {
  id: string;
  rentalOrderId: string;
  proposedById: string;
  respondedById?: string | null;
  status: RentalChangeStatus;
  previousStartAt: string;
  previousEndAt: string;
  previousPriceAmount: number;
  proposedStartAt: string;
  proposedEndAt: string;
  proposedPriceAmount: number;
  priceDifference: number;
  billableUnits: number;
  note?: string | null;
  responseNote?: string | null;
  respondedAt?: string | null;
  createdAt: string;
}

/** A proposed new schedule and package price for a paid Reverse order. */
export interface OrderChangeRequest {
  id: string;
  orderId: string;
  proposedById: string;
  respondedById?: string | null;
  status: RentalChangeStatus;
  previousStartAt: string;
  previousEndAt: string;
  previousAmount: number;
  proposedStartAt: string;
  proposedEndAt: string;
  proposedAmount: number;
  amountDifference: number;
  note?: string | null;
  responseNote?: string | null;
  respondedAt?: string | null;
  createdAt: string;
}

/** One Buyer checkout for every Seller chosen in a multi-Seller allocation. */
export interface OrderGroup {
  id: string;
  auctionId: string;
  serviceRequestId: string;
  buyerId: string;
  status: OrderStatus;
  totalAmount: number;
  currency: string;
  bookingStartAt: string;
  bookingEndAt: string;
  paymentExpiresAt: string;
  confirmedAt?: string | null;
  cancelledAt?: string | null;
  createdAt: string;
  title: string | null;
  orders: (Order & { receiptNumber: string | null })[];
}
