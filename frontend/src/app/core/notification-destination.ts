import { Notification } from './models';

function detailUrl(baseUrl: string, referenceId?: string | null): string {
  return referenceId ? `${baseUrl}/${referenceId}` : '/orders';
}

export function notificationDestination(notification: Notification): string {
  switch (notification.referenceType) {
    case 'RENTAL_ORDER':
      return detailUrl('/orders/rentals', notification.referenceId);
    case 'AUCTION_ORDER':
    case 'FORWARD_AUCTION':
    case 'REVERSE_AUCTION':
      return detailUrl('/orders', notification.referenceId);
    case 'ORDER_GROUP':
      return detailUrl('/orders/groups', notification.referenceId);
    case 'TOP_UP':
      return '/finance';
    case 'VERIFICATION_REQUEST':
      return '/verifications';
    case 'ASSET':
      return notification.referenceId ? `/assets/${notification.referenceId}` : '/assets';
    case 'AUCTION':
      return notification.referenceId ? `/auctions/${notification.referenceId}` : '/auctions';
    case 'BID':
      return '/auctions';
    default:
      break;
  }

  if (notification.type === 'WALLET_TOP_UP') {
    return '/finance';
  }

  if (notification.type.startsWith('VERIFICATION_')) {
    return '/verifications';
  }

  if (notification.type.startsWith('LISTING_')) {
    return notification.referenceId ? `/assets/${notification.referenceId}` : '/assets';
  }

  if (notification.type.startsWith('ORDER_') || notification.type.startsWith('RENTAL_')) {
    return '/orders';
  }

  if (notification.type.startsWith('AUCTION_') || notification.type.startsWith('BID_')) {
    return '/auctions';
  }

  return '/dashboard';
}
