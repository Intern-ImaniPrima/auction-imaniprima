const app = require('./app');
const env = require('./config/env');
const { validateSecurityConfiguration } = require('./config/security-policy');
const prisma = require('./config/prisma');
const { startAuctionAutoCloseScheduler } = require('./modules/auctions/auction-scheduler.service');
const { startListingMediaCleanupScheduler } = require('./modules/assets/listing-media-cleanup.service');
const { startAuthEmailOutboxCleanupScheduler } = require('./modules/auth/auth-email-outbox-cleanup.service');
const { startAuthEmailOutboxPublisher } = require('./modules/auth/auth-email-outbox.service');
const { startIdempotencyCleanupScheduler } = require('./modules/idempotency/idempotency-cleanup.service');
const {
  startFulfillmentEvidenceCleanupScheduler
} = require('./modules/fulfillment-evidence/fulfillment-evidence-cleanup.service');
const {
  startNotificationOutboxCleanupScheduler
} = require('./modules/notifications/notification-outbox-cleanup.service');
const { startNotificationOutboxPublisher } = require('./modules/notifications/notification-outbox.service');
const { startOrderPaymentExpiryScheduler } = require('./modules/orders/order-expiration.service');
const { startRentalPaymentExpiryScheduler } = require('./modules/rentals/rental-expiration.service');
const storageCleanupRunService = require('./modules/storage-cleanup/storage-cleanup-run.service');
const {
  startVerificationDocumentCleanupScheduler
} = require('./modules/verifications/verification-document-cleanup.service');
const authEmailService = require('./modules/auth/auth-email.service');
const { closeRealtime, createHttpServer, initializeRealtime } = require('./realtime/socket');
const logger = require('./utils/logger');

validateSecurityConfiguration(env);
const server = createHttpServer(app);
initializeRealtime(server);
void storageCleanupRunService
  .recoverExpiredRuns()
  .then((result) => {
    if (result.recovered > 0) {
      logger.warn('storage_cleanup_expired_runs_recovered', result);
    }
  })
  .catch((error) => {
    logger.error('storage_cleanup_expired_run_recovery_failed', {
      error: logger.serializeError(error)
    });
  });
const stopAuctionAutoCloseScheduler = startAuctionAutoCloseScheduler();
const stopListingMediaCleanupScheduler = startListingMediaCleanupScheduler();
const stopFulfillmentEvidenceCleanupScheduler = startFulfillmentEvidenceCleanupScheduler();
const stopAuthEmailOutboxCleanupScheduler = startAuthEmailOutboxCleanupScheduler();
const stopAuthEmailOutboxPublisher = startAuthEmailOutboxPublisher();
const stopIdempotencyCleanupScheduler = startIdempotencyCleanupScheduler();
const stopNotificationOutboxCleanupScheduler = startNotificationOutboxCleanupScheduler();
const stopNotificationOutboxPublisher = startNotificationOutboxPublisher();
const stopOrderPaymentExpiryScheduler = startOrderPaymentExpiryScheduler();
const stopRentalPaymentExpiryScheduler = startRentalPaymentExpiryScheduler();
const stopVerificationDocumentCleanupScheduler = startVerificationDocumentCleanupScheduler();
let shuttingDown = false;

server.listen(env.port, env.bindHost, () => {
  const authEmailStatus = authEmailService.getConfigurationStatus();

  logger.info('server_started', {
    port: env.port,
    bindHost: env.bindHost,
    nodeEnv: env.nodeEnv,
    mailProvider: authEmailStatus.provider
  });

  if (authEmailStatus.provider === 'preview') {
    logger.warn('auth_email_preview_provider_enabled', {
      nodeEnv: env.nodeEnv
    });
  }
});

function closeHttpServer() {
  if (!server.listening) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });
}

async function shutdown(signal, { exitCode = 0, error = null } = {}) {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  logger.info('server_shutdown_started', {
    signal,
    exitCode,
    error: logger.serializeError(error)
  });

  stopAuctionAutoCloseScheduler();
  stopListingMediaCleanupScheduler();
  stopFulfillmentEvidenceCleanupScheduler();
  stopAuthEmailOutboxCleanupScheduler();
  stopAuthEmailOutboxPublisher();
  stopIdempotencyCleanupScheduler();
  stopNotificationOutboxCleanupScheduler();
  stopNotificationOutboxPublisher();
  stopOrderPaymentExpiryScheduler();
  stopRentalPaymentExpiryScheduler();
  stopVerificationDocumentCleanupScheduler();

  const forceTimeout = setTimeout(() => {
    logger.error('server_shutdown_timeout', {
      signal,
      timeoutMs: env.shutdownTimeoutMs
    });
    server.closeAllConnections?.();
    process.exit(1);
  }, env.shutdownTimeoutMs);
  forceTimeout.unref?.();

  try {
    await closeRealtime();
    await closeHttpServer();
    await prisma.$disconnect();
    clearTimeout(forceTimeout);
    logger.info('server_shutdown_completed', {
      signal,
      exitCode
    });
    process.exitCode = exitCode;
  } catch (shutdownError) {
    clearTimeout(forceTimeout);
    logger.error('server_shutdown_failed', {
      signal,
      error: logger.serializeError(shutdownError)
    });
    process.exit(1);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('uncaughtException', (error) => void shutdown('UNCAUGHT_EXCEPTION', { exitCode: 1, error }));
process.on(
  'unhandledRejection',
  (error) =>
    void shutdown('UNHANDLED_REJECTION', {
      exitCode: 1,
      error: error instanceof Error ? error : new Error(String(error))
    })
);
