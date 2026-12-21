import { Routes } from '@angular/router';
import { unsavedChangesGuard } from './core/unsaved-changes.service';

import {
  activeSessionGuard,
  auctionIndexGuard,
  guestOnlyGuard,
  publicMarketplaceGuard,
  roleGuard,
} from './core/role.guard';

export const routes: Routes = [
  {
    path: 'members/:id',
    canActivate: [activeSessionGuard],
    loadComponent: () =>
      import('./pages/member-profile-page/member-profile-page').then((m) => m.MemberProfilePage),
  },
  {
    path: 'chat/:id',
    canActivate: [roleGuard],
    data: { roles: ['BUYER', 'VENDOR'] },
    loadComponent: () => import('./pages/chat-page/chat-page').then((m) => m.ChatPage),
  },
  {
    path: 'chat',
    canActivate: [roleGuard],
    data: { roles: ['BUYER', 'VENDOR'] },
    loadComponent: () => import('./pages/chat-page/chat-page').then((m) => m.ChatPage),
  },
  {
    path: 'account/security',
    canActivate: [activeSessionGuard],
    data: { allowMfaEnrollment: true },
    canDeactivate: [(component: { canLeave: () => boolean }) => component.canLeave()],
    loadComponent: () =>
      import('./pages/account-security-page/account-security-page').then(
        (m) => m.AccountSecurityPage,
      ),
  },
  {
    path: '',
    pathMatch: 'full',
    redirectTo: 'peta',
  },
  {
    path: 'dashboard',
    canActivate: [activeSessionGuard],
    loadComponent: () =>
      import('./pages/dashboard-page/dashboard-page').then((m) => m.DashboardPage),
  },
  {
    path: 'auth/forgot-password',
    canActivate: [guestOnlyGuard],
    data: { operation: 'forgot-password' },
    loadComponent: () =>
      import('./pages/account-access-page/account-access-page').then((m) => m.AccountAccessPage),
  },
  {
    path: 'auth/reset-password',
    data: { operation: 'reset-password' },
    loadComponent: () =>
      import('./pages/account-access-page/account-access-page').then((m) => m.AccountAccessPage),
  },
  {
    path: 'auth/verify-email',
    data: { operation: 'email-verification' },
    loadComponent: () =>
      import('./pages/account-access-page/account-access-page').then((m) => m.AccountAccessPage),
  },
  {
    path: 'account/email-verification',
    canActivate: [activeSessionGuard],
    data: { operation: 'email-verification' },
    loadComponent: () =>
      import('./pages/account-access-page/account-access-page').then((m) => m.AccountAccessPage),
  },
  {
    path: 'auth',
    canActivate: [guestOnlyGuard],
    loadComponent: () => import('./pages/auth-page/auth-page').then((m) => m.AuthPage),
  },
  {
    path: 'verifications',
    canActivate: [roleGuard],
    data: { roles: ['BUYER', 'VENDOR'] },
    loadComponent: () =>
      import('./pages/verification-page/verification-page').then((m) => m.VerificationPage),
  },
  {
    path: 'assets/:id',
    canActivate: [roleGuard],
    data: { roles: ['VENDOR'] },
    loadComponent: () =>
      import('./pages/seller-listing-detail-page/seller-listing-detail-page').then(
        (m) => m.SellerListingDetailPage,
      ),
  },
  {
    path: 'assets',
    canDeactivate: [unsavedChangesGuard],
    canActivate: [roleGuard],
    data: { roles: ['VENDOR'] },
    loadComponent: () => import('./pages/assets-page/assets-page').then((m) => m.AssetsPage),
  },
  {
    path: 'buyer/requests/:requestId',
    canDeactivate: [unsavedChangesGuard],
    canActivate: [roleGuard],
    data: { roles: ['BUYER'] },
    loadComponent: () =>
      import('./pages/buyer-requests-page/buyer-requests-page').then((m) => m.BuyerRequestsPage),
  },
  {
    path: 'buyer/requests',
    canDeactivate: [unsavedChangesGuard],
    canActivate: [roleGuard],
    data: { roles: ['BUYER'] },
    loadComponent: () =>
      import('./pages/buyer-requests-page/buyer-requests-page').then((m) => m.BuyerRequestsPage),
  },
  {
    path: 'seller/requests/:auctionId/bid',
    canActivate: [roleGuard],
    data: { roles: ['VENDOR'], pageMode: 'BID' },
    loadComponent: () =>
      import('./pages/auction-detail-page/auction-detail-page').then((m) => m.AuctionDetailPage),
  },
  {
    path: 'seller/requests/:auctionId',
    canActivate: [roleGuard],
    data: { roles: ['VENDOR'], pageMode: 'DETAIL' },
    loadComponent: () =>
      import('./pages/seller-requests-page/seller-requests-page').then((m) => m.SellerRequestsPage),
  },
  {
    path: 'tracking',
    canActivate: [roleGuard],
    data: { roles: ['VENDOR'] },
    loadComponent: () =>
      import('./pages/seller-tracking-page/seller-tracking-page').then((m) => m.SellerTrackingPage),
  },
  {
    path: 'seller/requests',
    canActivate: [roleGuard],
    data: { roles: ['VENDOR'], pageMode: 'LIST' },
    loadComponent: () =>
      import('./pages/seller-requests-page/seller-requests-page').then((m) => m.SellerRequestsPage),
  },
  {
    path: 'auctions/:id',
    canActivate: [roleGuard],
    data: { roles: ['BUYER', 'VENDOR', 'ADMIN'] },
    loadComponent: () =>
      import('./pages/auction-detail-page/auction-detail-page').then((m) => m.AuctionDetailPage),
  },
  {
    path: 'auctions',
    // Old forward-auction index: always redirected to the role's reverse-auction list.
    canActivate: [roleGuard, auctionIndexGuard],
    data: { roles: ['BUYER', 'VENDOR'] },
    children: [],
  },
  {
    path: 'beranda',
    canActivate: [publicMarketplaceGuard],
    loadComponent: () =>
      import('./pages/buyer-home-page/buyer-home-page').then((m) => m.BuyerHomePage),
  },
  {
    path: 'peta',
    canActivate: [publicMarketplaceGuard],
    loadComponent: () =>
      import('./pages/listing-map-page/listing-map-page').then((m) => m.ListingMapPage),
  },
  {
    path: 'rentals/:assetId',
    canActivate: [publicMarketplaceGuard],
    data: { roles: ['BUYER'] },
    loadComponent: () =>
      import('./pages/rental-detail-page/rental-detail-page').then((m) => m.RentalDetailPage),
  },
  {
    path: 'rentals',
    canActivate: [publicMarketplaceGuard],
    data: { roles: ['BUYER'] },
    loadComponent: () => import('./pages/rentals-page/rentals-page').then((m) => m.RentalsPage),
  },
  {
    path: 'lelang-balik',
    canActivate: [publicMarketplaceGuard],
    loadComponent: () =>
      import('./pages/public-auctions-page/public-auctions-page').then((m) => m.PublicAuctionsPage),
  },
  {
    path: 'lelang-balik/:id',
    canActivate: [publicMarketplaceGuard],
    loadComponent: () =>
      import('./pages/public-auctions-page/public-auctions-page').then((m) => m.PublicAuctionsPage),
  },
  {
    path: 'checkout/rentals/:id',
    canActivate: [roleGuard],
    data: { roles: ['BUYER'] },
    loadComponent: () =>
      import('./pages/rental-checkout-page/rental-checkout-page').then((m) => m.RentalCheckoutPage),
  },
  {
    path: 'orders/rentals/:id/receipt',
    canActivate: [roleGuard],
    data: { roles: ['BUYER', 'VENDOR', 'ADMIN'], receiptTargetType: 'RENTAL_ORDER' },
    loadComponent: () =>
      import('./pages/transaction-receipt-page/transaction-receipt-page').then(
        (m) => m.TransactionReceiptPage,
      ),
  },
  {
    path: 'orders/rentals/:id',
    canActivate: [roleGuard],
    data: { roles: ['BUYER', 'VENDOR', 'ADMIN'] },
    loadComponent: () =>
      import('./pages/rental-order-detail-page/rental-order-detail-page').then(
        (m) => m.RentalOrderDetailPage,
      ),
  },
  {
    path: 'orders/:id/receipt',
    canActivate: [roleGuard],
    data: { roles: ['BUYER', 'VENDOR', 'ADMIN'], receiptTargetType: 'AUCTION_ORDER' },
    loadComponent: () =>
      import('./pages/transaction-receipt-page/transaction-receipt-page').then(
        (m) => m.TransactionReceiptPage,
      ),
  },
  {
    path: 'orders/groups/:id',
    canActivate: [roleGuard],
    data: { roles: ['BUYER', 'ADMIN'] },
    loadComponent: () =>
      import('./pages/order-group-page/order-group-page').then((m) => m.OrderGroupPage),
  },
  {
    path: 'orders/:id',
    canActivate: [roleGuard],
    data: { roles: ['BUYER', 'VENDOR', 'ADMIN'] },
    loadComponent: () =>
      import('./pages/auction-order-detail-page/auction-order-detail-page').then(
        (m) => m.AuctionOrderDetailPage,
      ),
  },
  {
    path: 'orders',
    canActivate: [roleGuard],
    data: { roles: ['BUYER', 'VENDOR'] },
    loadComponent: () => import('./pages/orders-page/orders-page').then((m) => m.OrdersPage),
  },
  {
    path: 'notifications',
    canActivate: [activeSessionGuard],
    loadComponent: () =>
      import('./pages/notifications-page/notifications-page').then((m) => m.NotificationsPage),
  },
  {
    path: 'admin/configuration',
    canActivate: [roleGuard],
    data: { roles: ['ADMIN'] },
    loadComponent: () =>
      import('./pages/admin-marketplace-config-page/admin-marketplace-config-page').then(
        (m) => m.AdminMarketplaceConfigPage,
      ),
  },
  {
    path: 'admin/listings',
    canActivate: [roleGuard],
    data: { roles: ['ADMIN'] },
    loadComponent: () =>
      import('./pages/admin-listings-page/admin-listings-page').then((m) => m.AdminListingsPage),
  },
  {
    path: 'admin/verifications',
    canActivate: [roleGuard],
    data: { roles: ['ADMIN'] },
    loadComponent: () =>
      import('./pages/admin-verifications-page/admin-verifications-page').then(
        (m) => m.AdminVerificationsPage,
      ),
  },
  {
    path: 'admin',
    canActivate: [roleGuard],
    data: { roles: ['ADMIN'] },
    loadComponent: () =>
      import('./pages/admin-operations-page/admin-operations-page').then(
        (m) => m.AdminOperationsPage,
      ),
  },
  {
    path: 'finance',
    canActivate: [roleGuard],
    data: { roles: ['BUYER'] },
    loadComponent: () => import('./pages/finance-page/finance-page').then((m) => m.FinancePage),
  },
  {
    path: 'access-denied',
    loadComponent: () =>
      import('./pages/access-denied-page/access-denied-page').then((m) => m.AccessDeniedPage),
  },
  {
    path: '**',
    redirectTo: 'auth',
  },
];
