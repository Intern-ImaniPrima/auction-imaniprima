jest.mock('../../../config/prisma', () => ({
  order: { findMany: jest.fn() },
  rentalOrder: { findMany: jest.fn() }
}));

const prisma = require('../../../config/prisma');
const ROLES = require('../../../constants/roles');
const workspaceService = require('../order-workspace.service');

const buyerId = '11111111-1111-4111-8111-111111111111';
const vendorId = '22222222-2222-4222-8222-222222222222';

function order(overrides = {}) {
  return {
    id: '30000000-0000-4000-8000-000000000001',
    orderType: 'REVERSE_AUCTION',
    auctionId: '40000000-0000-4000-8000-000000000001',
    winningBidId: '50000000-0000-4000-8000-000000000001',
    buyerId,
    vendorId,
    amount: 900000,
    currency: 'IDR',
    status: 'CONFIRMED',
    bookingStartAt: new Date('2026-09-27T01:00:00.000Z'),
    bookingEndAt: new Date('2026-09-27T09:00:00.000Z'),
    createdAt: new Date('2026-09-26T01:00:00.000Z'),
    buyer: null,
    vendor: null,
    auction: null,
    winningBid: null,
    asset: null,
    availability: null,
    serviceRequest: null,
    ...overrides
  };
}

function rental(overrides = {}) {
  return {
    id: '60000000-0000-4000-8000-000000000001',
    buyerId,
    vendorId,
    assetId: '70000000-0000-4000-8000-000000000001',
    availabilityId: '80000000-0000-4000-8000-000000000001',
    priceAmount: 650000,
    currency: 'IDR',
    status: 'COMPLETED',
    bookingStartAt: new Date('2026-09-25T01:00:00.000Z'),
    bookingEndAt: new Date('2026-09-25T09:00:00.000Z'),
    createdAt: new Date('2026-09-24T01:00:00.000Z'),
    buyer: null,
    vendor: null,
    asset: null,
    availability: null,
    ...overrides
  };
}

describe('order workspace service', () => {
  it('prioritizes paid reverse orders awaiting readiness and clears the action after acknowledgement', async () => {
    prisma.rentalOrder.findMany.mockResolvedValue([]);
    prisma.order.findMany.mockResolvedValue([order({ bookingEndAt: new Date('2099-01-01T00:00:00Z') })]);
    const actor = { userId: vendorId, roles: ['VENDOR'] };
    const query = { statusGroup: 'ACTION_REQUIRED', kind: 'AUCTION', page: 1, limit: 6 };
    expect((await workspaceService.list(actor, query)).items).toHaveLength(1);
    prisma.order.findMany.mockResolvedValue([
      order({ bookingEndAt: new Date('2099-01-01T00:00:00Z'), sellerAcknowledgedAt: new Date() })
    ]);
    expect((await workspaceService.list(actor, query)).items).toHaveLength(0);
  });
  beforeEach(() => jest.clearAllMocks());

  it('places paid rentals awaiting seller readiness in action required even before service ends', async () => {
    prisma.order.findMany.mockResolvedValue([]);
    prisma.rentalOrder.findMany.mockResolvedValue([
      rental({ status: 'CONFIRMED', bookingEndAt: new Date('2099-10-24T02:00:00Z') })
    ]);
    const auth = { userId: vendorId, roles: [ROLES.VENDOR] };
    const query = { statusGroup: 'ACTION_REQUIRED', kind: 'RENTAL', sort: 'PRIORITY', page: 1, limit: 6 };
    const before = await workspaceService.list(auth, query);
    expect(before.items).toHaveLength(1);
    expect(before.facets.actionRequired).toBe(1);
    prisma.rentalOrder.findMany.mockResolvedValue([
      rental({
        status: 'CONFIRMED',
        bookingEndAt: new Date('2099-10-24T02:00:00Z'),
        sellerAcknowledgedAt: new Date()
      })
    ]);
    const after = await workspaceService.list(auth, query);
    expect(after.items).toHaveLength(0);
    expect(after.facets.actionRequired).toBe(0);
  });

  it('combines seller orders, prioritizes actionable fulfillment, and paginates', async () => {
    prisma.order.findMany.mockResolvedValue([
      order(),
      order({
        id: '30000000-0000-4000-8000-000000000002',
        status: 'PENDING_PAYMENT',
        amount: 1200000,
        createdAt: new Date('2026-09-28T01:00:00.000Z')
      })
    ]);
    prisma.rentalOrder.findMany.mockResolvedValue([rental()]);

    const result = await workspaceService.list(
      { userId: vendorId, roles: [ROLES.VENDOR] },
      { statusGroup: 'ALL', kind: 'ALL', sort: 'PRIORITY', page: 1, limit: 2 }
    );

    expect(prisma.order.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { vendorId } }));
    expect(prisma.rentalOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { vendorId } })
    );
    expect(result.items.map((item) => item.kind)).toEqual(['AUCTION', 'AUCTION']);
    expect(result.items[0].order.id).toBe('30000000-0000-4000-8000-000000000001');
    expect(result.meta).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
    expect(result.facets).toEqual({
      all: 3,
      actionRequired: 1,
      inProgress: 2,
      completed: 1,
      cancelled: 0
    });
  });

  it('treats unpaid buyer orders as actionable and can query rentals only', async () => {
    prisma.rentalOrder.findMany.mockResolvedValue([
      rental({ status: 'PENDING_PAYMENT', createdAt: new Date('2026-09-29T01:00:00.000Z') })
    ]);

    const result = await workspaceService.list(
      { userId: buyerId, roles: [ROLES.BUYER] },
      {
        statusGroup: 'ACTION_REQUIRED',
        kind: 'RENTAL',
        sort: 'NEWEST',
        page: 1,
        limit: 6
      }
    );

    expect(prisma.order.findMany).not.toHaveBeenCalled();
    expect(prisma.rentalOrder.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { buyerId } }));
    expect(result.items).toHaveLength(1);
    expect(result.facets.actionRequired).toBe(1);
  });

  it('builds relation search filters without weakening participant ownership', () => {
    const where = workspaceService.buildOrderWhere(
      { userId: vendorId, roles: [ROLES.VENDOR] },
      { q: 'dokumen regional' }
    );

    expect(where).toEqual({
      AND: [
        { vendorId },
        {
          OR: expect.arrayContaining([
            { auction: { is: { title: { contains: 'dokumen regional', mode: 'insensitive' } } } },
            {
              serviceRequest: {
                is: { title: { contains: 'dokumen regional', mode: 'insensitive' } }
              }
            }
          ])
        }
      ]
    });
  });
});
