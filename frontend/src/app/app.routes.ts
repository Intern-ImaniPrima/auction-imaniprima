import { Routes } from '@angular/router';

import { activeSessionGuard, guestOnlyGuard, roleGuard } from './core/role.guard';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    redirectTo: 'auth',
  },
  {
    path: 'dashboard',
    canActivate: [activeSessionGuard],
    loadComponent: () =>
      import('./pages/dashboard-page/dashboard-page').then((m) => m.DashboardPage),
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
    canActivate: [roleGuard],
    data: { roles: ['VENDOR'] },
    loadComponent: () => import('./pages/assets-page/assets-page').then((m) => m.AssetsPage),
  },
  {
    path: 'buyer/requests/:requestId',
    canActivate: [roleGuard],
    data: { roles: ['BUYER'] },
    loadComponent: () =>
      import('./pages/buyer-requests-page/buyer-requests-page').then((m) => m.BuyerRequestsPage),
  },
  {
    path: 'buyer/requests',
    canActivate: [roleGuard],
    data: { roles: ['BUYER'] },
    loadComponent: () =>
      import('./pages/buyer-requests-page/buyer-requests-page').then((m) => m.BuyerRequestsPage),
  },
  {
    path: 'seller/requests',
    canActivate: [roleGuard],
    data: { roles: ['VENDOR'] },
    loadComponent: () =>
      import('./pages/seller-requests-page/seller-requests-page').then((m) => m.SellerRequestsPage),
  },
  {
    path: 'auctions',
    canActivate: [roleGuard],
    data: { roles: ['BUYER', 'VENDOR'] },
    loadComponent: () => import('./pages/auctions-page/auctions-page').then((m) => m.AuctionsPage),
  },
  {
    path: 'rentals/:assetId',
    canActivate: [roleGuard],
    data: { roles: ['BUYER'] },
    loadComponent: () =>
      import('./pages/rental-detail-page/rental-detail-page').then((m) => m.RentalDetailPage),
  },
  {
    path: 'rentals',
    canActivate: [roleGuard],
    data: { roles: ['BUYER'] },
    loadComponent: () => import('./pages/rentals-page/rentals-page').then((m) => m.RentalsPage),
  },
  {
    path: 'checkout/rentals/:id',
    canActivate: [roleGuard],
    data: { roles: ['BUYER'] },
    loadComponent: () =>
      import('./pages/rental-checkout-page/rental-checkout-page').then((m) => m.RentalCheckoutPage),
  },
  {
    path: 'orders/:id',
    canActivate: [roleGuard],
    data: { roles: ['BUYER', 'VENDOR'] },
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
