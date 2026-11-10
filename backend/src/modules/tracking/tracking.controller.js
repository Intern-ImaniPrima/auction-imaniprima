const { successResponse } = require('../../utils/api-response');
const service = require('./tracking.service');
const assignment = require('./tracking-assignment.service');

function respond(operation, statusCode = 200) {
  return async (req, res, next) => {
    try {
      return successResponse(res, { statusCode, data: await operation(req) });
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = {
  assigned: respond((req) => assignment.assigned(req.auth, req.params, req.query)),
  candidates: respond((req) => assignment.candidates(req.auth, req.params, req.query)),
  catalog: respond((req) => service.list(req.auth, req.query, 'catalog')),
  mine: respond((req) => service.list(req.auth, req.query, 'mine')),
  admin: respond((req) => service.list(req.auth, req.query, 'admin')),
  create: respond((req) => service.create(req.auth, req.user, req.body), 201),
  update: respond((req) => service.update(req.params.id, req.auth, req.body)),
  retire: respond((req) => service.retire(req.params.id, req.auth)),
  assign: respond((req) => service.assign(req.params.id, req.auth, req.body)),
  forOrder: respond((req) => service.forOrder(req.auth, req.params, req.query))
};
