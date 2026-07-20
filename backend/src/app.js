const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const env = require('./config/env');
const authRoutes = require('./modules/auth/auth.routes');
const assetRoutes = require('./modules/assets/asset.routes');
const availabilityRoutes = require('./modules/availabilities/availability.routes');
const healthRoutes = require('./modules/health/health.routes');
const verificationRoutes = require('./modules/verifications/verification.routes');
const notFoundMiddleware = require('./middlewares/not-found.middleware');
const errorMiddleware = require('./middlewares/error.middleware');

const app = express();

app.use(helmet());
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

if (env.nodeEnv !== 'test') {
  app.use(morgan('dev'));
}

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/assets/:assetId/availabilities', availabilityRoutes);
app.use('/api/v1/assets', assetRoutes);
app.use('/api/v1/health', healthRoutes);
app.use('/api/v1/verifications', verificationRoutes);

app.use(notFoundMiddleware);
app.use(errorMiddleware);

module.exports = app;
