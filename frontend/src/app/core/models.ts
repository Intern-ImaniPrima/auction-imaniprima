export type RoleName = 'BUYER' | 'VENDOR' | 'ADMIN';
export type VerificationStatus = 'UNVERIFIED' | 'PENDING' | 'VERIFIED' | 'REJECTED';
export type UserStatus = 'ACTIVE' | 'SUSPENDED' | 'DELETED';
export type AssetType =
  'DOCUMENT_HANDLING' | 'COURIER_SERVICE' | 'VEHICLE' | 'WAREHOUSE' | 'MANPOWER' | 'OTHER';
export type AssetStatus =
  'DRAFT' | 'PENDING_APPROVAL' | 'ACTIVE' | 'REJECTED' | 'INACTIVE' | 'ARCHIVED';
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
  | 'VERIFICATION_APPROVED'
  | 'VERIFICATION_REJECTED';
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
}

export interface ApiResponse<T> {
  success: boolean;
  message: string;
  data: T;
}

export interface AuthData {
  user: User;
  tokens: {
    accessToken: string;
    refreshToken: string;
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
  companyName?: string | null;
  submittedNote?: string | null;
  reviewNote?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
}

export interface Asset {
  id: string;
  ownerId: string;
  categoryId?: string | null;
  name: string;
  description?: string | null;
  assetType: AssetType;
  status: AssetStatus;
  baseLocation: string;
  serviceArea?: string | null;
  capacityValue?: number | null;
  capacityUnit?: string | null;
  metadata?: Record<string, unknown> | null;
  submittedAt?: string | null;
  reviewedAt?: string | null;
  reviewNote?: string | null;
  createdAt: string;
  updatedAt?: string;
  owner?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus' | 'status'> | null;
  category?: Category | null;
  attributeValues?: ListingAttributeValue[];
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  durationUnit?: string | null;
  status: string;
  createdAt?: string;
  updatedAt?: string;
  attributes?: CategoryAttribute[];
}

export interface CategoryAttribute {
  id: string;
  categoryId?: string;
  attributeTypeId?: string;
  label: string;
  isRequired: boolean;
  isFilterable: boolean;
  sortOrder: number;
  options?: Record<string, unknown> | null;
  validation?: Record<string, unknown> | null;
  attributeType?: {
    id: string;
    code: string;
    name: string;
    valueType: string;
    description?: string | null;
  } | null;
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
  id: string;
  assetId: string;
  status: AvailabilityStatus;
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
  serviceArea?: string | null;
  capacityValue?: number | null;
  capacityUnit?: string | null;
  metadata?: Record<string, unknown> | null;
  owner?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus'> | null;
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
  order?: {
    id: string;
    orderType: OrderType;
    winningBidId: string;
    buyerId: string;
    vendorId: string;
    amount: number;
    currency: string;
    status: OrderStatus;
    createdAt: string;
  } | null;
  creator?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus'> | null;
}

export interface Bid {
  id: string;
  auctionId: string;
  bidderId: string;
  assetId?: string | null;
  amount: number;
  currency: string;
  status: BidStatus;
  notes?: string | null;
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

export interface Order {
  id: string;
  orderType: OrderType;
  auctionId: string;
  winningBidId: string;
  buyerId: string;
  vendorId: string;
  assetId?: string | null;
  availabilityId?: string | null;
  serviceRequestId?: string | null;
  amount: number;
  currency: string;
  status: OrderStatus;
  notes?: string | null;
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
  id: string;
  buyerId: string;
  vendorId: string;
  assetId: string;
  availabilityId: string;
  priceAmount: number;
  currency: string;
  status: RentalOrderStatus;
  notes?: string | null;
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
  walletId: string;
  targetType: PaymentTargetType;
  orderId?: string | null;
  rentalOrderId?: string | null;
  amount: number;
  currency: string;
  status: PaymentStatus;
  paidAt?: string | null;
  failedReason?: string | null;
  createdAt: string;
  updatedAt: string;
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
