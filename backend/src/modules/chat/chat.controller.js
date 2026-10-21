const { successResponse } = require('../../utils/api-response');
const service = require('./chat.service');

function handle(operation, statusCode = 200) {
  return async (req, res, next) => {
    try {
      return successResponse(res, { statusCode, data: await operation(req) });
    } catch (error) {
      return next(error);
    }
  };
}
module.exports = {
  start: handle((req) => service.start(req.auth, req.body), 201),
  list: handle((req) => service.list(req.auth, req.query)),
  unread: handle((req) => service.unreadCount(req.auth)),
  messages: handle((req) => service.messages(req.auth, req.params.id, req.query)),
  send: handle((req) => service.send(req.auth, req.params.id, req.body), 201),
  read: handle((req) => service.markRead(req.auth, req.params.id, req.body.through)),
  block: handle((req) => service.block(req.auth, req.params.id, req.body.blocked))
};
