const router = require('express').Router();
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const controller = require('./tracking.controller');
const v = require('./tracking.validation');

router.use(authenticate);
router.get('/catalog', validateQuery(v.listTrackingQuery), controller.catalog);
router.get('/me', authorizeRoles('VENDOR'), validateQuery(v.listTrackingQuery), controller.mine);
router.get('/admin', authorizeRoles('ADMIN'), validateQuery(v.listTrackingQuery), controller.admin);
router.post('/units', authorizeRoles('VENDOR'), validateBody(v.createTrackingUnit), controller.create);
router.patch(
  '/units/:id',
  authorizeRoles('VENDOR'),
  validateParams(v.unitParams),
  validateBody(v.updateTrackingUnit),
  controller.update
);
router.delete('/units/:id', authorizeRoles('VENDOR'), validateParams(v.unitParams), controller.retire);
router.put(
  '/units/:id/assignment',
  authorizeRoles('VENDOR'),
  validateParams(v.unitParams),
  validateBody(v.assignTrackingUnit),
  controller.assign
);
router.get(
  '/orders/:targetType/:targetId/assignments',
  authorizeRoles('VENDOR'),
  validateParams(v.targetParams),
  validateQuery(v.trackingPageQuery),
  controller.assigned
);
router.get(
  '/orders/:targetType/:targetId/units',
  authorizeRoles('VENDOR'),
  validateParams(v.targetParams),
  validateQuery(v.trackingPageQuery),
  controller.candidates
);
router.get(
  '/orders/:targetType/:targetId',
  validateParams(v.targetParams),
  validateQuery(v.trackingPageQuery),
  controller.forOrder
);

module.exports = router;
