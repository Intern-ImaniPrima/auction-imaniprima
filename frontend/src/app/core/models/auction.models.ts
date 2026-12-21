import { User } from './auth.models';
import {
  Asset,
  Availability,
  AvailabilityAsset,
  Category,
  CategoryAttribute,
} from './catalog.models';
import {
  AssetType,
  AuctionStatus,
  AuctionType,
  BidStatus,
  ListingTrackingMode,
  OrderStatus,
  OrderType,
  ServiceRequestStatus,
} from './common.models';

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
    requireMatchingSpecs?: boolean;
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
  requireMatchingSpecs?: boolean;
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
