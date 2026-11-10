const { successResponse } = require('../../utils/api-response');
const rentalCatalogService = require('./rental-catalog.service');
const rentalChangeService = require('./rental-change.service');
const rentalService = require('./rental.service');

async function create(req, res, next) {
  try {
    const data = await rentalService.create(req.auth, req.user, req.body);

    return successResponse(res, {
      statusCode: 201,
      message: 'Rental created successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listMine(req, res, next) {
  try {
    const data = await rentalService.listMine(req.auth, req.query);

    return successResponse(res, {
      message: 'My rentals retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listAvailableSlots(req, res, next) {
  try {
    const data = await rentalService.listAvailableSlots(req.auth, req.query);

    return successResponse(res, {
      message: 'Available rental slots retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listCatalog(req, res, next) {
  try {
    const data = await rentalCatalogService.list(req.auth, req.query);

    return successResponse(res, {
      message: 'Rental catalog retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function list(req, res, next) {
  try {
    const data = await rentalService.list(req.query);

    return successResponse(res, {
      message: 'Rentals retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getById(req, res, next) {
  try {
    const data = await rentalService.getById(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Rental retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listTimeline(req, res, next) {
  try {
    const data = await rentalService.listTimeline(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Rental timeline retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function cancel(req, res, next) {
  try {
    const data = await rentalService.cancel(req.params.id, req.auth, req.body);

    return successResponse(res, {
      message: 'Rental cancelled successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function complete(req, res, next) {
  try {
    const data = await rentalService.complete(req.params.id, req.auth, req.body);

    return successResponse(res, {
      message: 'Rental completed successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function acknowledge(req, res, next) {
  try {
    const data = await rentalService.acknowledge(req.params.id, req.auth, req.body);
    return successResponse(res, { message: 'Seller readiness confirmed successfully', data });
  } catch (error) {
    return next(error);
  }
}

async function listChanges(req, res, next) {
  try {
    const data = await rentalChangeService.list(req.params.id, req.auth);
    return successResponse(res, { message: 'Rental change requests retrieved successfully', data });
  } catch (error) {
    return next(error);
  }
}

async function proposeChange(req, res, next) {
  try {
    const data = await rentalChangeService.propose(req.params.id, req.auth, req.body);
    return successResponse(res, { statusCode: 201, message: 'Rental change proposed successfully', data });
  } catch (error) {
    return next(error);
  }
}

function answerChange(action) {
  return async (req, res, next) => {
    try {
      const data = await rentalChangeService[action](req.params.id, req.params.requestId, req.auth, req.body);
      return successResponse(res, { message: 'Rental change request updated successfully', data });
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = {
  acknowledge,
  acceptChange: answerChange('accept'),
  listChanges,
  proposeChange,
  rejectChange: answerChange('reject'),
  withdrawChange: answerChange('withdraw'),
  cancel,
  complete,
  create,
  getById,
  listCatalog,
  listAvailableSlots,
  listTimeline,
  list,
  listMine
};
