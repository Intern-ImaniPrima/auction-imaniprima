const path = require('path');
const dotenv = require('dotenv');

dotenv.config();

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 3000),
  databaseUrl: process.env.DATABASE_URL,
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET,
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET,
  accessTokenExpiresIn: process.env.ACCESS_TOKEN_EXPIRES_IN || '15m',
  refreshTokenExpiresIn: process.env.REFRESH_TOKEN_EXPIRES_IN || '7d',
  emailVerificationTokenExpiresIn: process.env.EMAIL_VERIFICATION_TOKEN_EXPIRES_IN || '24h',
  passwordResetTokenExpiresIn: process.env.PASSWORD_RESET_TOKEN_EXPIRES_IN || '1h',
  auctionAutoCloseEnabled: process.env.AUCTION_AUTO_CLOSE_ENABLED !== 'false',
  auctionAutoCloseIntervalMs: Number(process.env.AUCTION_AUTO_CLOSE_INTERVAL_MS || 60_000),
  auctionLockTimeoutMs: Number(process.env.AUCTION_LOCK_TIMEOUT_MS || 3_000),
  uploadRoot: process.env.UPLOAD_ROOT || path.resolve(process.cwd(), 'uploads'),
  verificationMaxUploadSizeBytes: Number(process.env.VERIFICATION_MAX_UPLOAD_SIZE_BYTES || 5 * 1024 * 1024)
};

module.exports = env;
