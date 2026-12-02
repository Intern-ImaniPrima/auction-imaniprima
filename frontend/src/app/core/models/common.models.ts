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
export type ListingLocationMode = 'FIXED' | 'MOVING';
export type ListingTrackingMode = 'NONE' | 'SIMULATED';

/** WGS84 point the Seller chose on the map; not a verified GPS fix. */
export interface MapPoint {
  latitude: number;
  longitude: number;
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

export interface ApiResponse<T> {
  success: boolean;
  message: string;
  data: T;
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
