const express = require('express');
const { authenticate, authorizeRoles } = require('../../middlewares/auth.middleware');
const { validateBody, validateParams, validateQuery } = require('../../middlewares/validate.middleware');
const schema = require('./chat.validation');
const controller = require('./chat.controller');

const router = express.Router();
router.use(authenticate, authorizeRoles('BUYER', 'VENDOR'));
router.get('/', validateQuery(schema.listQuery), controller.list);
router.get('/unread-count', controller.unread);
router.post('/', validateBody(schema.startBody), controller.start);
router.get(
  '/:id/messages',
  validateParams(schema.idParams),
  validateQuery(schema.messagesQuery),
  controller.messages
);
router.post(
  '/:id/messages',
  validateParams(schema.idParams),
  validateBody(schema.messageBody),
  controller.send
);
router.patch('/:id/read', validateParams(schema.idParams), validateBody(schema.readBody), controller.read);
router.patch('/:id/block', validateParams(schema.idParams), validateBody(schema.blockBody), controller.block);
module.exports = router;
