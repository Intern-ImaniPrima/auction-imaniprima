-- Tells a Buyer when a paid order that has not ended loses its last tracking unit.
ALTER TYPE "NotificationType" ADD VALUE 'TRACKING_UNIT_CHANGED';
