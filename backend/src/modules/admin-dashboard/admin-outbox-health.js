const env = require('../../config/env');
const {
  OPERATIONAL_ALERT_CODES,
  OPERATIONAL_ALERT_SEVERITIES,
  OPERATIONAL_HEALTH_STATUSES
} = require('../../constants/admin-dashboard');

function positiveIntegerOrDefault(value, fallback) {
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

function resolveOperationalHealthStatus(alerts) {
  if (alerts.some((alert) => alert.severity === OPERATIONAL_ALERT_SEVERITIES.CRITICAL)) {
    return OPERATIONAL_HEALTH_STATUSES.CRITICAL;
  }

  return alerts.length > 0 ? OPERATIONAL_HEALTH_STATUSES.WARNING : OPERATIONAL_HEALTH_STATUSES.HEALTHY;
}

function buildNotificationOutboxOperations(metrics) {
  const thresholds = {
    duePendingWarning: positiveIntegerOrDefault(env.notificationOutboxPendingWarningThreshold, 100),
    failedCritical: positiveIntegerOrDefault(env.notificationOutboxFailedCriticalThreshold, 1)
  };
  const alerts = [];
  const failedCount = metrics.byStatus.FAILED || 0;

  if (failedCount >= thresholds.failedCritical) {
    alerts.push({
      code: OPERATIONAL_ALERT_CODES.NOTIFICATION_OUTBOX_FAILED_EVENTS,
      severity: OPERATIONAL_ALERT_SEVERITIES.CRITICAL,
      message: 'Notification outbox has failed events that require admin retry',
      count: failedCount,
      threshold: thresholds.failedCritical
    });
  }

  if (metrics.duePending >= thresholds.duePendingWarning) {
    alerts.push({
      code: OPERATIONAL_ALERT_CODES.NOTIFICATION_OUTBOX_PENDING_BACKLOG,
      severity: OPERATIONAL_ALERT_SEVERITIES.WARNING,
      message: 'Notification outbox pending backlog reached the warning threshold',
      count: metrics.duePending,
      threshold: thresholds.duePendingWarning
    });
  }

  return {
    ...metrics,
    status: resolveOperationalHealthStatus(alerts),
    thresholds,
    alerts
  };
}

function buildAuthEmailOutboxOperations(metrics) {
  const thresholds = {
    duePendingWarning: positiveIntegerOrDefault(env.authEmailOutboxPendingWarningThreshold, 25),
    expiredPendingWarning: positiveIntegerOrDefault(env.authEmailOutboxExpiredWarningThreshold, 1),
    failedCritical: positiveIntegerOrDefault(env.authEmailOutboxFailedCriticalThreshold, 1)
  };
  const alerts = [];
  const failedCount = metrics.byStatus.FAILED || 0;

  if (failedCount >= thresholds.failedCritical) {
    alerts.push({
      code: OPERATIONAL_ALERT_CODES.AUTH_EMAIL_OUTBOX_FAILED_EVENTS,
      severity: OPERATIONAL_ALERT_SEVERITIES.CRITICAL,
      message: 'Auth email outbox has failed deliveries; users must request fresh links',
      count: failedCount,
      threshold: thresholds.failedCritical
    });
  }

  if (metrics.expiredPending >= thresholds.expiredPendingWarning) {
    alerts.push({
      code: OPERATIONAL_ALERT_CODES.AUTH_EMAIL_OUTBOX_EXPIRED_EVENTS,
      severity: OPERATIONAL_ALERT_SEVERITIES.WARNING,
      message: 'Auth email outbox contains links that expired before delivery',
      count: metrics.expiredPending,
      threshold: thresholds.expiredPendingWarning
    });
  }

  if (metrics.duePending >= thresholds.duePendingWarning) {
    alerts.push({
      code: OPERATIONAL_ALERT_CODES.AUTH_EMAIL_OUTBOX_PENDING_BACKLOG,
      severity: OPERATIONAL_ALERT_SEVERITIES.WARNING,
      message: 'Auth email outbox deliverable backlog reached the warning threshold',
      count: metrics.duePending,
      threshold: thresholds.duePendingWarning
    });
  }

  return {
    ...metrics,
    status: resolveOperationalHealthStatus(alerts),
    failedEventRecovery: 'REQUEST_FRESH_LINK',
    thresholds,
    alerts
  };
}

module.exports = {
  buildAuthEmailOutboxOperations,
  buildNotificationOutboxOperations
};
