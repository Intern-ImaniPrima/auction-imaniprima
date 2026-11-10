const { successResponse } = require('../../utils/api-response');
const auctionService = require('./auction.service');
const sellerOpportunityService = require('./seller-opportunity.service');
const allocationService = require('./auction-allocation.service');
const orderGroupService = require('../order-groups/order-group.service');

async function previewAllocation(req, res, next) {
  try {
    const data = await allocationService.preview(req.params.id, req.auth, req.body);
    return successResponse(res, {
      message: 'Pratinjau alokasi berhasil dihitung. Belum ada pesanan atau pembayaran.',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function confirmAllocation(req, res, next) {
  try {
    const { orderGroupId } = await allocationService.confirm(req.params.id, req.auth, req.body);
    const data = await orderGroupService.getById(orderGroupId, req.auth);
    return successResponse(res, {
      statusCode: 201,
      message: 'Alokasi dikonfirmasi. Bayar seluruh kelompok sekaligus sebelum batas waktu.',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function create(req, res, next) {
  try {
    const data = await auctionService.create(req.auth, req.user, req.body);

    return successResponse(res, {
      statusCode: 201,
      message: 'Auction created successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function list(req, res, next) {
  try {
    const data = await auctionService.list(req.query, req.auth);

    return successResponse(res, {
      message: 'Auctions retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listMine(req, res, next) {
  try {
    const data = await auctionService.listMine(req.auth.userId, req.query);

    return successResponse(res, {
      message: 'My auctions retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function listSellerOpportunities(req, res, next) {
  try {
    const data = await sellerOpportunityService.list(req.auth, req.query);

    return successResponse(res, {
      message: 'Seller opportunities retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function getById(req, res, next) {
  try {
    const data = await auctionService.getById(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Auction retrieved successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function update(req, res, next) {
  try {
    const data = await auctionService.update(req.params.id, req.auth, req.user, req.body);

    return successResponse(res, {
      message: 'Auction updated successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function publish(req, res, next) {
  try {
    const data = await auctionService.publish(req.params.id, req.auth, req.user);

    return successResponse(res, {
      message: 'Auction published successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function cancel(req, res, next) {
  try {
    const data = await auctionService.cancel(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Auction cancelled successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function close(req, res, next) {
  try {
    const data = await auctionService.close(req.params.id, req.auth);

    return successResponse(res, {
      message: 'Auction closed successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

async function selectWinner(req, res, next) {
  try {
    const data = await auctionService.selectWinner(req.params.id, req.auth, req.body.bidId);

    return successResponse(res, {
      message: 'Auction winner selected successfully',
      data
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  confirmAllocation,
  previewAllocation,
  cancel,
  close,
  create,
  getById,
  list,
  listMine,
  listSellerOpportunities,
  publish,
  selectWinner,
  update
};
