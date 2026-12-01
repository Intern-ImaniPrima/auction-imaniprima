export type RoleName = 'BUYER' | 'VENDOR' | 'ADMIN';
export type VerificationStatus = 'UNVERIFIED' | 'PENDING' | 'VERIFIED' | 'REJECTED';
export type UserStatus = 'ACTIVE' | 'SUSPENDED' | 'DELETED';
export type CategoryStatus = 'ACTIVE' | 'ARCHIVED';
export type MarketplaceMode = 'MULTI_SELLER' | 'SINGLE_SELLER';
export type PaymentSimulationMode = 'WALLET' | 'MARK_AS_PAID';
export type AttributeValueType =
  'TEXT' | 'NUMBER' | 'SINGLE_SELECT' | 'BOOLEAN' | 'LOCATION' | 'DIMENSION' | 'JSON';
export type AssetType =
  'DOCUMENT_HANDLING' | 'COURIER_SERVICE' | 'VEHICLE' | 'WAREHOUSE' | 'MANPOWER' | 'OTHER';
export type AssetStatus =
  'DRAFT' | 'INVENTORY' | 'PENDING_APPROVAL' | 'ACTIVE' | 'REJECTED' | 'INACTIVE' | 'ARCHIVED';
export type AvailabilityStatus = 'AVAILABLE' | 'RESERVED' | 'BLOCKED' | 'CANCELLED';
export type AuctionType = 'FORWARD' | 'REVERSE';
export type AuctionStatus = 'DRAFT' | 'SCHEDULED' | 'OPEN' | 'CLOSED' | 'CANCELLED';
export type BidStatus = 'ACTIVE' | 'WITHDRAWN' | 'WINNING' | 'REJECTED';
export type OrderType = 'FORWARD_AUCTION' | 'REVERSE_AUCTION';
export type OrderStatus = 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED' | 'COMPLETED';
export type RentalOrderStatus = 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED' | 'COMPLETED';
export type ServiceRequestStatus = 'DRAFT' | 'OPEN' | 'ON_AUCTION' | 'CLOSED' | 'CANCELLED';
export type PaymentTargetType = 'AUCTION_ORDER' | 'RENTAL_ORDER';
export type PaymentStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED';
export type RentalDurationUnit = 'hour' | 'day' | 'night' | 'week' | 'booking';
export type WalletTransactionType = 'TOP_UP' | 'PAYMENT' | 'REFUND';
export type WalletTransactionStatus = 'SUCCEEDED' | 'FAILED';
export type VerificationRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type NotificationType =
  | 'WALLET_TOP_UP'
  | 'PAYMENT_SUCCEEDED'
  | 'BID_SUBMITTED'
  | 'BID_WITHDRAWN'
  | 'AUCTION_CLOSED'
  | 'AUCTION_WINNER_SELECTED'
  | 'ORDER_CANCELLED'
  | 'ORDER_COMPLETED'
  | 'RENTAL_CANCELLED'
  | 'RENTAL_COMPLETED'
  | 'RENTAL_ACKNOWLEDGED'
  | 'RENTAL_CHANGE_PROPOSED'
  | 'RENTAL_CHANGE_ANSWERED'
  | 'ORDER_ACKNOWLEDGED'
  | 'VERIFICATION_APPROVED'
  | 'VERIFICATION_REJECTED'
  | 'LISTING_APPROVED'
  | 'LISTING_REJECTED'
  | 'FULFILLMENT_EVIDENCE_ADDED'
  | 'TRACKING_UNIT_CHANGED';
export type NotificationReadFilter = 'ALL' | 'READ' | 'UNREAD';
export type DocumentType =
  'PERSONAL_ID' | 'COMPANY_LEGAL_DOCUMENT' | 'TAX_DOCUMENT' | 'BUSINESS_LICENSE' | 'OTHER';

export interface User {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  emailVerifiedAt?: string | null;
  verificationStatus: VerificationStatus;
  status: UserStatus;
  roles: RoleName[];
  mfaEnabled?: boolean;
  mfaEnrollmentRequired?: boolean;
}

export type LoginResult = AuthData | { mfaRequired: true };

export interface ApiResponse<T> {
  success: boolean;
  message: string;
  data: T;
}

export interface AuthData {
  user: User;
  tokens: {
    accessToken: string;
    refreshToken?: string;
    tokenType: 'Bearer';
  };
}

export interface VerificationRequest {
  id: string;
  userId: string;
  status: VerificationRequestStatus;
  documentType: DocumentType;
  documentNumber?: string | null;
  documentUrl: string;
  documentOriginalName?: string | null;
  documentMimeType?: string | null;
  documentSizeBytes?: number | null;
  companyName?: string | null;
  submittedNote?: string | null;
  reviewNote?: string | null;
  reviewerId?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  updatedAt?: string;
  user?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus' | 'status'> | null;
  reviewer?: Pick<User, 'id' | 'name' | 'email'> | null;
}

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

export type ListingLocationMode = 'FIXED' | 'MOVING';
export type ListingTrackingMode = 'NONE' | 'SIMULATED';

/** WGS84 point the Seller chose on the map; not a verified GPS fix. */
export interface MapPoint {
  latitude: number;
  longitude: number;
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

export interface OperatingHours {
  timeZone: 'Asia/Jakarta';
  daysOfWeek: number[];
  opensAt: string;
  closesAt: string;
}

export interface CapacitySegment {
  startAt: string;
  endAt: string;
  reservedQuantity: number;
  availableQuantity: number;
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

export type ReverseFulfillmentMode = 'SINGLE_SELLER' | 'MULTI_SELLER';
export type BidPriceBasis = 'FIXED_PACKAGE' | 'PER_UNIT';

export interface AuctionOrderSummary {
  id: string;
  orderType: OrderType;
  winningBidId: string;
  buyerId: string;
  vendorId: string;
  amount: number;
  quantity?: number;
  currency: string;
  status: OrderStatus;
  createdAt: string;
}

/** Buyer and Admin see every Seller share; a chosen Seller sees only id, status and deadline. */
export interface AuctionOrderGroupSummary {
  id: string;
  status: OrderStatus;
  paymentExpiresAt: string;
  /** Rent of every Seller share; deposits are charged on top. */
  totalAmount?: number;
  depositAmount?: number;
  currency?: string;
  orders?: (AuctionOrderSummary | null)[];
}

export interface Auction {
  id: string;
  creatorId: string;
  assetId?: string | null;
  availabilityId?: string | null;
  serviceRequestId?: string | null;
  title: string;
  description?: string | null;
  auctionType: AuctionType;
  status: AuctionStatus;
  startAt: string;
  endAt: string;
  startingPrice: number;
  reservePrice?: number | null;
  bidStepAmount?: number | null;
  currency: string;
  publishedAt?: string | null;
  cancelledAt?: string | null;
  closedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  asset?: AvailabilityAsset | null;
  availability?: Availability | null;
  serviceRequest?: ServiceRequest | null;
  order?: AuctionOrderSummary | null;
  orderGroup?: AuctionOrderGroupSummary | null;
  creator?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus'> | null;
}

export interface Bid {
  id: string;
  auctionId: string;
  bidderId: string;
  assetId?: string | null;
  amount: number;
  /** Units offered; amount is the complete total for all of them. */
  quantity?: number;
  /** PER_UNIT quotes may be partly allocated; a FIXED_PACKAGE is taken whole. */
  priceBasis?: BidPriceBasis;
  unitOfferAmount?: number | null;
  currency: string;
  status: BidStatus;
  /** Offers of the same Seller that this submission replaced (one active offer per Seller). */
  revisedBidIds?: string[];
  notes?: string | null;
  offeredStartAt?: string | null;
  offeredEndAt?: string | null;
  offerSnapshot?: {
    trackingMode?: ListingTrackingMode | null;
    version: number;
    listingName: string;
    baseLocation?: string;
    quantity?: number;
    fulfillmentMode?: ReverseFulfillmentMode;
    priceBasis?: BidPriceBasis;
    unitOfferAmount?: number | null;
    offeredTotalAmount?: number;
    requestedQuantity?: number;
    requestedMaxQuantity?: number;
    /** Listing deposit per unit frozen with the offer; absent when the listing has none. */
    depositPerUnit?: number;
    attributes: {
      categoryAttributeId: string;
      label: string;
      requested: unknown;
      offered: unknown;
      options?: unknown;
      needsReview: boolean;
    }[];
  } | null;
  submittedAt: string;
  withdrawnAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  bidder?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus'> | null;
  auction?: Auction | null;
  asset?: Pick<
    Asset,
    | 'id'
    | 'ownerId'
    | 'categoryId'
    | 'name'
    | 'assetType'
    | 'status'
    | 'baseLocation'
    | 'serviceArea'
    | 'totalQuantity'
  > | null;
}

export interface ServiceRequest {
  id: string;
  buyerId: string;
  categoryId?: string | null;
  requestType: AssetType;
  title: string;
  description?: string | null;
  originLocation?: string | null;
  destinationLocation?: string | null;
  startAt: string;
  endAt: string;
  maxBudget?: number | null;
  /** Minimum units required; maxQuantity null means exactly this many. */
  quantity?: number;
  maxQuantity?: number | null;
  fulfillmentMode?: ReverseFulfillmentMode;
  currency: string;
  status: ServiceRequestStatus;
  metadata?: Record<string, unknown> | null;
  openedAt?: string | null;
  cancelledAt?: string | null;
  closedAt?: string | null;
  createdAt: string;
  updatedAt?: string;
  buyer?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus'> | null;
  category?: Category | null;
  requestedAttributeValues?: RequestedAttributeValue[];
}

export interface RequestedAttributeValue {
  id: string;
  serviceRequestId: string;
  categoryAttributeId: string;
  value: unknown;
  normalizedText?: string | null;
  normalizedNumber?: number | null;
  normalizedBoolean?: boolean | null;
  createdAt?: string;
  updatedAt?: string;
  categoryAttribute?: CategoryAttribute | null;
}

export interface ServiceRequestSummary {
  id: string;
  buyerId: string;
  requestType: AssetType;
  title: string;
  status: ServiceRequestStatus;
  startAt: string;
  endAt: string;
  maxBudget?: number | null;
  currency: string;
}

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
  usageAddress?: import('./region-address').RegionAddress;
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

export interface Wallet {
  id: string;
  userId: string;
  balance: number;
  currency: string;
  createdAt: string;
  updatedAt: string;
}

export interface WalletTransaction {
  id: string;
  walletId: string;
  userId: string;
  paymentId?: string | null;
  type: WalletTransactionType;
  status: WalletTransactionStatus;
  amount: number;
  currency: string;
  balanceBefore: number;
  balanceAfter: number;
  description?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  createdAt: string;
  user?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus'> | null;
}

export interface Payment {
  id: string;
  payerId: string;
  walletId?: string | null;
  markedPaidById?: string | null;
  targetType: PaymentTargetType;
  simulationMode?: PaymentSimulationMode;
  orderId?: string | null;
  rentalOrderId?: string | null;
  amount: number;
  currency: string;
  status: PaymentStatus;
  paidAt?: string | null;
  markedPaidNote?: string | null;
  failedReason?: string | null;
  receiptNumber?: string | null;
  receiptSnapshot?: PaymentReceipt | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentReceiptParty {
  id: string;
  name: string;
  email: string;
}

export interface PaymentReceipt {
  version: number;
  receiptNumber: string;
  issuedAt: string;
  issuer: {
    name: string;
    documentType: 'SIMULATED_PAYMENT_RECEIPT';
  };
  payment: {
    id: string;
    status: 'SUCCEEDED';
    simulationMode: PaymentSimulationMode;
    amount: number;
    currency: string;
    paidAt: string;
    markedPaidNote?: string | null;
  };
  transaction: {
    targetType: PaymentTargetType;
    targetId: string;
    orderType: OrderType | 'DIRECT_RENTAL';
    title: string;
    status: OrderStatus | RentalOrderStatus;
    createdAt: string;
    notes?: string | null;
    specificationSnapshot?: OrderSpecificationSnapshot | null;
    pricing?: {
      basis: 'FIXED_OFFER' | 'DURATION_RATE';
      totalAmount: number;
      bookingStartAt: string | null;
      bookingEndAt: string | null;
      unitPriceAmount: number | null;
      durationUnit: string | null;
      billableUnits: number | null;
      /** Present on receipts issued after unit quantities were introduced. */
      quantity?: number;
      /** Present only on rental receipts that include a simulated deposit. */
      rentAmount?: number;
      depositAmount?: number;
      depositPolicy?: 'SIMULATED_RETURNED_IN_FULL_ON_COMPLETION';
    };
  };
  parties: {
    buyer: PaymentReceiptParty;
    seller: PaymentReceiptParty;
  };
  disclaimer: string;
}

export interface Notification {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  referenceType?: string | null;
  referenceId?: string | null;
  readAt?: string | null;
  createdAt: string;
  user?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus'> | null;
}

export interface PageResult<T> {
  items: T[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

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

export interface AllocationSelection {
  bidId: string;
  quantity?: number;
}

export type AllocationIssueCode = 'QUANTITY_SHORTAGE' | 'QUANTITY_EXCESS' | 'BUDGET_EXCEEDED';

export interface AllocationIssue {
  code: AllocationIssueCode;
  missingQuantity?: number;
  excessQuantity?: number;
  budgetAmount?: number;
  excessAmount?: number;
}

export interface AllocationPreview {
  previewOnly: true;
  canConfirm: boolean;
  currency: string;
  totalAmount: number;
  /** Simulated deposits of the chosen offers, charged with the rent and returned on completion. */
  depositAmount?: number;
  complete: boolean;
  withinBudget: boolean;
  issues: AllocationIssue[];
  coverage: {
    startAt: string;
    endAt: string;
    minimumQuantity: number;
    maximumQuantity: number;
    allocatedQuantity: number;
  }[];
  allocations: {
    bidId: string;
    seller: { id: string; name: string };
    asset: { id: string; name: string };
    quantity: number;
    priceBasis: BidPriceBasis;
    unitOfferAmount: number | null;
    amount: number;
  }[];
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
