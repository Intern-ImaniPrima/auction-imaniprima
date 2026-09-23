export type CaptureRole = 'guest' | 'buyer' | 'seller' | 'admin';
export type CaptureAction = 'open-buyer-request-dialog' | 'open-seller-listing-dialog';

export interface CaptureScreen {
  id: string;
  label: string;
  role: CaptureRole;
  route: string;
  action?: CaptureAction;
}

const IDS = {
  rentalListing: '20000000-0000-4000-8000-000000000001',
  serviceRequest: '40000000-0000-4000-8000-000000000001',
  reverseAuction: '50000000-0000-4000-8000-000000000002',
  auctionOrder: '70000000-0000-4000-8000-000000000001',
  rentalOrder: '70000000-0000-4000-8000-000000000002',
};

export const CAPTURE_SCREENS: readonly CaptureScreen[] = [
  {
    id: '01-authentication-login',
    label: 'Authentication - Login',
    role: 'guest',
    route: '/auth',
  },
  {
    id: '02-authentication-forgot-password',
    label: 'Authentication - Forgot Password',
    role: 'guest',
    route: '/auth/forgot-password',
  },
  {
    id: '03-buyer-rental-catalog',
    label: 'Buyer - Rental Catalog',
    role: 'buyer',
    route: '/rentals',
  },
  {
    id: '04-buyer-rental-detail',
    label: 'Buyer - Rental Detail',
    role: 'buyer',
    route: `/rentals/${IDS.rentalListing}`,
  },
  {
    id: '05-buyer-rental-checkout',
    label: 'Buyer - Rental Checkout',
    role: 'buyer',
    route: `/checkout/rentals/${IDS.rentalOrder}`,
  },
  {
    id: '06-buyer-request-list',
    label: 'Buyer - Reverse Auction Requests',
    role: 'buyer',
    route: '/buyer/requests',
  },
  {
    id: '07-buyer-create-request-dialog',
    label: 'Buyer - Create Request Dialog',
    role: 'buyer',
    route: '/buyer/requests',
    action: 'open-buyer-request-dialog',
  },
  {
    id: '08-buyer-request-detail',
    label: 'Buyer - Request Detail',
    role: 'buyer',
    route: `/buyer/requests/${IDS.serviceRequest}`,
  },
  {
    id: '09-buyer-auction-list',
    label: 'Buyer - Auction List',
    role: 'buyer',
    route: '/auctions',
  },
  {
    id: '10-buyer-auction-room',
    label: 'Buyer - Auction Room',
    role: 'buyer',
    route: `/auctions/${IDS.reverseAuction}`,
  },
  {
    id: '11-buyer-orders',
    label: 'Buyer - Orders',
    role: 'buyer',
    route: '/orders',
  },
  {
    id: '12-buyer-rental-order',
    label: 'Buyer - Rental Order Detail',
    role: 'buyer',
    route: `/orders/rentals/${IDS.rentalOrder}`,
  },
  {
    id: '13-buyer-auction-order',
    label: 'Buyer - Auction Order Detail',
    role: 'buyer',
    route: `/orders/${IDS.auctionOrder}`,
  },
  {
    id: '14-buyer-wallet',
    label: 'Buyer - Wallet and Simulated Payment',
    role: 'buyer',
    route: '/finance',
  },
  {
    id: '15-buyer-verification',
    label: 'Buyer - Account Verification',
    role: 'buyer',
    route: '/verifications',
  },
  {
    id: '16-buyer-notifications',
    label: 'Buyer - Notifications',
    role: 'buyer',
    route: '/notifications',
  },
  {
    id: '17-seller-dashboard',
    label: 'Seller - Dashboard',
    role: 'seller',
    route: '/dashboard',
  },
  {
    id: '18-seller-listings',
    label: 'Seller - Listings and Schedules',
    role: 'seller',
    route: '/assets',
  },
  {
    id: '19-seller-create-listing-dialog',
    label: 'Seller - Create Listing Dialog',
    role: 'seller',
    route: '/assets',
    action: 'open-seller-listing-dialog',
  },
  {
    id: '20-seller-listing-detail',
    label: 'Seller - Listing Detail',
    role: 'seller',
    route: `/assets/${IDS.rentalListing}`,
  },
  {
    id: '21-seller-request-market',
    label: 'Seller - Buyer Requests',
    role: 'seller',
    route: '/seller/requests',
  },
  {
    id: '22-seller-auction-list',
    label: 'Seller - Auction List',
    role: 'seller',
    route: '/auctions',
  },
  {
    id: '23-seller-auction-room',
    label: 'Seller - Auction Room',
    role: 'seller',
    route: `/auctions/${IDS.reverseAuction}`,
  },
  {
    id: '24-seller-orders',
    label: 'Seller - Incoming Orders',
    role: 'seller',
    route: '/orders',
  },
  {
    id: '25-seller-rental-order',
    label: 'Seller - Rental Order Detail',
    role: 'seller',
    route: `/orders/rentals/${IDS.rentalOrder}`,
  },
  {
    id: '26-seller-auction-order',
    label: 'Seller - Auction Order Detail',
    role: 'seller',
    route: `/orders/${IDS.auctionOrder}`,
  },
  {
    id: '27-seller-verification',
    label: 'Seller - Business Verification',
    role: 'seller',
    route: '/verifications',
  },
  {
    id: '28-seller-notifications',
    label: 'Seller - Notifications',
    role: 'seller',
    route: '/notifications',
  },
  {
    id: '29-admin-dashboard',
    label: 'Admin - Dashboard',
    role: 'admin',
    route: '/dashboard',
  },
  {
    id: '30-admin-operations',
    label: 'Admin - Operations',
    role: 'admin',
    route: '/admin',
  },
  {
    id: '31-admin-configuration',
    label: 'Admin - Marketplace Configuration',
    role: 'admin',
    route: '/admin/configuration',
  },
  {
    id: '32-admin-verifications',
    label: 'Admin - Account Verification Review',
    role: 'admin',
    route: '/admin/verifications',
  },
  {
    id: '33-admin-listing-review',
    label: 'Admin - Listing Review',
    role: 'admin',
    route: '/admin/listings',
  },
  {
    id: '34-admin-rental-order',
    label: 'Admin - Rental Order Inspection',
    role: 'admin',
    route: `/orders/rentals/${IDS.rentalOrder}`,
  },
  {
    id: '35-admin-auction-order',
    label: 'Admin - Auction Order Inspection',
    role: 'admin',
    route: `/orders/${IDS.auctionOrder}`,
  },
  {
    id: '36-admin-notifications',
    label: 'Admin - Notifications',
    role: 'admin',
    route: '/notifications',
  },
] as const;
