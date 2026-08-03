const path = require('path');
const dotenv = require('dotenv');

dotenv.config();

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 3000),
  trustProxyHops: Number(process.env.TRUST_PROXY_HOPS || 0),
  databaseUrl: process.env.DATABASE_URL,
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET,
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET,
  accessTokenExpiresIn: process.env.ACCESS_TOKEN_EXPIRES_IN || '15m',
  refreshTokenExpiresIn: process.env.REFRESH_TOKEN_EXPIRES_IN || '7d',
  emailVerificationTokenExpiresIn: process.env.EMAIL_VERIFICATION_TOKEN_EXPIRES_IN || '24h',
  passwordResetTokenExpiresIn: process.env.PASSWORD_RESET_TOKEN_EXPIRES_IN || '1h',
  frontendBaseUrl: process.env.FRONTEND_BASE_URL || 'http://localhost:4200',
  authDeliveryPreviewEnabled:
    process.env.AUTH_DELIVERY_PREVIEW_ENABLED === 'true' ||
    (process.env.AUTH_DELIVERY_PREVIEW_ENABLED === undefined &&
      (process.env.NODE_ENV || 'development') === 'development'),
  authDeliveryMinimumResponseMs: Number(
    process.env.AUTH_DELIVERY_MINIMUM_RESPONSE_MS ||
      ((process.env.NODE_ENV || 'development') === 'test' ? 0 : 1000)
  ),
  authEmailOutboxEncryptionSecret:
    process.env.AUTH_EMAIL_OUTBOX_ENCRYPTION_SECRET || process.env.JWT_REFRESH_SECRET || null,
  authEmailOutboxPublisherEnabled: process.env.AUTH_EMAIL_OUTBOX_PUBLISHER_ENABLED !== 'false',
  authEmailOutboxPublisherIntervalMs: Number(
    process.env.AUTH_EMAIL_OUTBOX_PUBLISHER_INTERVAL_MS || 1000
  ),
  authEmailOutboxPublisherBatchSize: Number(
    process.env.AUTH_EMAIL_OUTBOX_PUBLISHER_BATCH_SIZE || 50
  ),
  authEmailOutboxLeaseMs: Number(process.env.AUTH_EMAIL_OUTBOX_LEASE_MS || 30_000),
  authEmailOutboxRetryDelayMs: Number(process.env.AUTH_EMAIL_OUTBOX_RETRY_DELAY_MS || 5_000),
  authEmailOutboxMaxRetryDelayMs: Number(
    process.env.AUTH_EMAIL_OUTBOX_MAX_RETRY_DELAY_MS || 60 * 60 * 1000
  ),
  authEmailOutboxMaxAttempts: Number(process.env.AUTH_EMAIL_OUTBOX_MAX_ATTEMPTS || 5),
  authEmailOutboxCleanupEnabled: process.env.AUTH_EMAIL_OUTBOX_CLEANUP_ENABLED !== 'false',
  authEmailOutboxCleanupIntervalMs: Number(
    process.env.AUTH_EMAIL_OUTBOX_CLEANUP_INTERVAL_MS || 60 * 60 * 1000
  ),
  authEmailOutboxCleanupBatchSize: Number(
    process.env.AUTH_EMAIL_OUTBOX_CLEANUP_BATCH_SIZE || 1000
  ),
  authEmailOutboxRetentionHours: Number(
    process.env.AUTH_EMAIL_OUTBOX_RETENTION_HOURS || 7 * 24
  ),
  mailProvider: process.env.MAIL_PROVIDER || 'preview',
  mailFromName: process.env.MAIL_FROM_NAME || 'Imani Marketplace',
  mailFromAddress: process.env.MAIL_FROM_ADDRESS || 'no-reply@imaniprima.local',
  mailReplyTo: process.env.MAIL_REPLY_TO || null,
  smtpHost: process.env.SMTP_HOST || null,
  smtpPort: Number(process.env.SMTP_PORT || 587),
  smtpSecure: process.env.SMTP_SECURE === 'true',
  smtpUser: process.env.SMTP_USER || null,
  smtpPassword: process.env.SMTP_PASSWORD || null,
  smtpConnectionTimeoutMs: Number(process.env.SMTP_CONNECTION_TIMEOUT_MS || 10_000),
  smtpSocketTimeoutMs: Number(process.env.SMTP_SOCKET_TIMEOUT_MS || 20_000),
  auctionAutoCloseEnabled: process.env.AUCTION_AUTO_CLOSE_ENABLED !== 'false',
  auctionAutoCloseIntervalMs: Number(process.env.AUCTION_AUTO_CLOSE_INTERVAL_MS || 60_000),
  auctionLockTimeoutMs: Number(process.env.AUCTION_LOCK_TIMEOUT_MS || 3_000),
  auctionOrderPaymentExpiryEnabled: process.env.AUCTION_ORDER_PAYMENT_EXPIRY_ENABLED !== 'false',
  auctionOrderPaymentExpiryMinutes: Number(process.env.AUCTION_ORDER_PAYMENT_EXPIRY_MINUTES || 30),
  auctionOrderPaymentExpiryIntervalMs: Number(process.env.AUCTION_ORDER_PAYMENT_EXPIRY_INTERVAL_MS || 60_000),
  auctionOrderPaymentExpiryBatchSize: Number(process.env.AUCTION_ORDER_PAYMENT_EXPIRY_BATCH_SIZE || 100),
  rentalPaymentExpiryEnabled: process.env.RENTAL_PAYMENT_EXPIRY_ENABLED !== 'false',
  rentalPaymentExpiryMinutes: Number(process.env.RENTAL_PAYMENT_EXPIRY_MINUTES || 30),
  rentalPaymentExpiryIntervalMs: Number(process.env.RENTAL_PAYMENT_EXPIRY_INTERVAL_MS || 60_000),
  rentalPaymentExpiryBatchSize: Number(process.env.RENTAL_PAYMENT_EXPIRY_BATCH_SIZE || 100),
  idempotencyCleanupEnabled: process.env.IDEMPOTENCY_CLEANUP_ENABLED !== 'false',
  idempotencyCleanupIntervalMs: Number(process.env.IDEMPOTENCY_CLEANUP_INTERVAL_MS || 60 * 60 * 1000),
  idempotencyCleanupBatchSize: Number(process.env.IDEMPOTENCY_CLEANUP_BATCH_SIZE || 1000),
  idempotencyRetentionHours: Number(process.env.IDEMPOTENCY_RETENTION_HOURS || 24),
  notificationOutboxPublisherEnabled: process.env.NOTIFICATION_OUTBOX_PUBLISHER_ENABLED !== 'false',
  notificationOutboxPublisherIntervalMs: Number(process.env.NOTIFICATION_OUTBOX_PUBLISHER_INTERVAL_MS || 1000),
  notificationOutboxPublisherBatchSize: Number(process.env.NOTIFICATION_OUTBOX_PUBLISHER_BATCH_SIZE || 100),
  notificationOutboxLeaseMs: Number(process.env.NOTIFICATION_OUTBOX_LEASE_MS || 30_000),
  notificationOutboxRetryDelayMs: Number(process.env.NOTIFICATION_OUTBOX_RETRY_DELAY_MS || 5_000),
  notificationOutboxMaxAttempts: Number(process.env.NOTIFICATION_OUTBOX_MAX_ATTEMPTS || 10),
  notificationOutboxCleanupEnabled: process.env.NOTIFICATION_OUTBOX_CLEANUP_ENABLED !== 'false',
  notificationOutboxCleanupIntervalMs: Number(process.env.NOTIFICATION_OUTBOX_CLEANUP_INTERVAL_MS || 60 * 60 * 1000),
  notificationOutboxCleanupBatchSize: Number(process.env.NOTIFICATION_OUTBOX_CLEANUP_BATCH_SIZE || 1000),
  notificationOutboxRetentionHours: Number(process.env.NOTIFICATION_OUTBOX_RETENTION_HOURS || 7 * 24),
  notificationOutboxPendingWarningThreshold: Number(
    process.env.NOTIFICATION_OUTBOX_PENDING_WARNING_THRESHOLD || 100
  ),
  notificationOutboxFailedCriticalThreshold: Number(
    process.env.NOTIFICATION_OUTBOX_FAILED_CRITICAL_THRESHOLD || 1
  ),
  rateLimitEnabled: process.env.RATE_LIMIT_ENABLED !== 'false',
  authRateLimitWindowMs: Number(process.env.AUTH_RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000),
  authRateLimitMax: Number(process.env.AUTH_RATE_LIMIT_MAX || 30),
  mutationRateLimitWindowMs: Number(process.env.MUTATION_RATE_LIMIT_WINDOW_MS || 60 * 1000),
  mutationRateLimitMax: Number(process.env.MUTATION_RATE_LIMIT_MAX || 120),
  healthDatabaseTimeoutMs: Number(process.env.HEALTH_DATABASE_TIMEOUT_MS || 2000),
  shutdownTimeoutMs: Number(process.env.SHUTDOWN_TIMEOUT_MS || 10_000),
  uploadRoot: process.env.UPLOAD_ROOT || path.resolve(process.cwd(), 'uploads'),
  verificationMaxUploadSizeBytes: Number(process.env.VERIFICATION_MAX_UPLOAD_SIZE_BYTES || 5 * 1024 * 1024)
};

module.exports = env;
