const prisma = require('../../config/prisma');
const { SERVICE_REQUEST_STATUSES } = require('../../constants/service-requests');
const { serializeServiceRequest, serviceRequestInclude } = require('./service-request.serializer');

const ACTIVE_STATUSES = [SERVICE_REQUEST_STATUSES.OPEN, SERVICE_REQUEST_STATUSES.ON_AUCTION];
const HISTORY_STATUSES = [SERVICE_REQUEST_STATUSES.CLOSED, SERVICE_REQUEST_STATUSES.CANCELLED];

function statusGroupWhere(statusGroup) {
  if (!statusGroup || statusGroup === 'ALL') return {};
  if (statusGroup === 'ACTIVE') return { status: { in: ACTIVE_STATUSES } };
  if (statusGroup === 'HISTORY') return { status: { in: HISTORY_STATUSES } };
  if (statusGroup === 'BIDDING') return { status: SERVICE_REQUEST_STATUSES.ON_AUCTION };
  if (statusGroup === 'SELECTED') {
    return {
      auctions: {
        some: {
          orders: {
            some: {}
          }
        }
      }
    };
  }

  return { status: statusGroup };
}

function requestOrderBy(sort) {
  if (sort === 'SERVICE_ASC') return [{ startAt: 'asc' }, { id: 'asc' }];
  if (sort === 'BUDGET_DESC') return [{ maxBudget: 'desc' }, { id: 'asc' }];
  return [{ updatedAt: 'desc' }, { id: 'asc' }];
}

function statusCount(groups, status) {
  return groups.find((group) => group.status === status)?._count._all || 0;
}

async function list(auth, query) {
  const page = query.page || 1;
  const limit = query.limit || 6;
  const where = {
    buyerId: auth.userId,
    ...statusGroupWhere(query.statusGroup)
  };

  if (query.categoryId) where.categoryId = query.categoryId;
  if (query.q) {
    where.OR = [
      { title: { contains: query.q, mode: 'insensitive' } },
      { description: { contains: query.q, mode: 'insensitive' } },
      { originLocation: { contains: query.q, mode: 'insensitive' } },
      { destinationLocation: { contains: query.q, mode: 'insensitive' } },
      { category: { is: { name: { contains: query.q, mode: 'insensitive' } } } }
    ];
  }

  const ownerWhere = { buyerId: auth.userId };
  const [total, requests, groupedStatuses, selected] = await prisma.$transaction([
    prisma.serviceRequest.count({ where }),
    prisma.serviceRequest.findMany({
      where,
      orderBy: requestOrderBy(query.sort),
      skip: (page - 1) * limit,
      take: limit,
      include: serviceRequestInclude
    }),
    prisma.serviceRequest.groupBy({
      by: ['status'],
      where: ownerWhere,
      _count: { _all: true }
    }),
    prisma.serviceRequest.count({
      where: {
        ...ownerWhere,
        auctions: {
          some: {
            orders: {
              some: {}
            }
          }
        }
      }
    })
  ]);

  const draft = statusCount(groupedStatuses, SERVICE_REQUEST_STATUSES.DRAFT);
  const open = statusCount(groupedStatuses, SERVICE_REQUEST_STATUSES.OPEN);
  const bidding = statusCount(groupedStatuses, SERVICE_REQUEST_STATUSES.ON_AUCTION);
  const closed = statusCount(groupedStatuses, SERVICE_REQUEST_STATUSES.CLOSED);
  const cancelled = statusCount(groupedStatuses, SERVICE_REQUEST_STATUSES.CANCELLED);

  return {
    items: requests.map((request) => serializeServiceRequest(request, auth)),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    },
    facets: {
      all: draft + open + bidding + closed + cancelled,
      active: open + bidding,
      drafts: draft,
      bidding,
      selected,
      completed: closed + cancelled
    }
  };
}

module.exports = {
  list,
  requestOrderBy,
  statusGroupWhere
};
