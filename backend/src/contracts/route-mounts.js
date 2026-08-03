const adminDashboardRoutes = require('../modules/admin-dashboard/admin-dashboard.routes');
const assetRoutes = require('../modules/assets/asset.routes');
const attributeTypeRoutes = require('../modules/attribute-types/attribute-type.routes');
const auctionRoutes = require('../modules/auctions/auction.routes');
const auditLogRoutes = require('../modules/audit-logs/audit-log.routes');
const authRoutes = require('../modules/auth/auth.routes');
const availabilityRoutes = require('../modules/availabilities/availability.routes');
const bidRoutes = require('../modules/bids/bid.routes');
const categoryRoutes = require('../modules/categories/category.routes');
const healthRoutes = require('../modules/health/health.routes');
const marketplaceConfigRoutes = require('../modules/marketplace-config/marketplace-config.routes');
const metaRoutes = require('../modules/meta/meta.routes');
const notificationRoutes = require('../modules/notifications/notification.routes');
const orderRoutes = require('../modules/orders/order.routes');
const paymentRoutes = require('../modules/payments/payment.routes');
const rentalRoutes = require('../modules/rentals/rental.routes');
const serviceRequestRoutes = require('../modules/service-requests/service-request.routes');
const userRoutes = require('../modules/users/user.routes');
const verificationRoutes = require('../modules/verifications/verification.routes');
const walletRoutes = require('../modules/wallets/wallet.routes');
const { API_PREFIX } = require('./route-mounts.constants');

const routeMounts = Object.freeze([
  { basePath: '/admin/dashboard', router: adminDashboardRoutes },
  { basePath: '/audit-logs', router: auditLogRoutes },
  { basePath: '/auth', router: authRoutes },
  { basePath: '/auctions', router: auctionRoutes },
  { basePath: '/assets/:assetId/availabilities', router: availabilityRoutes },
  { basePath: '/assets', router: assetRoutes },
  { basePath: '/attribute-types', router: attributeTypeRoutes },
  { basePath: '/bids', router: bidRoutes },
  { basePath: '/categories', router: categoryRoutes },
  { basePath: '/health', router: healthRoutes },
  { basePath: '/marketplace-config', router: marketplaceConfigRoutes },
  { basePath: '/meta', router: metaRoutes },
  { basePath: '/notifications', router: notificationRoutes },
  { basePath: '/orders', router: orderRoutes },
  { basePath: '/payments', router: paymentRoutes },
  { basePath: '/rentals', router: rentalRoutes },
  { basePath: '/service-requests', router: serviceRequestRoutes },
  { basePath: '/users', router: userRoutes },
  { basePath: '/verifications', router: verificationRoutes },
  { basePath: '/wallet', router: walletRoutes }
]);

module.exports = {
  API_PREFIX,
  routeMounts
};
