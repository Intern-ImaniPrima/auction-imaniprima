import { User } from './auth.models';
import {
  OrderStatus,
  OrderType,
  PaymentSimulationMode,
  PaymentStatus,
  PaymentTargetType,
  RentalOrderStatus,
  WalletTransactionStatus,
  WalletTransactionType,
} from './common.models';
import { OrderSpecificationSnapshot } from './order.models';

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
