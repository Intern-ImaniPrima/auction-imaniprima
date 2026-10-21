const prisma = require('../../config/prisma');
const HttpError = require('../../utils/http-error');
const { toPublicUploadPath } = require('../../utils/file-storage');
const marketplaceConfig = require('../marketplace-config/marketplace-config.service');

const memberSelect = {
  id: true,
  name: true,
  verificationStatus: true,
  status: true,
  createdAt: true,
  roles: { select: { role: { select: { name: true } } } }
};

function serializeMember(user) {
  return {
    id: user.id,
    name: user.name,
    role: user.roles.some((entry) => entry.role.name === 'VENDOR') ? 'VENDOR' : 'BUYER',
    verified: user.verificationStatus === 'VERIFIED',
    joinedAt: user.createdAt
  };
}

async function findMember(id, client = prisma) {
  const user = await client.user.findUnique({ where: { id }, select: memberSelect });
  if (
    !user ||
    user.status !== 'ACTIVE' ||
    !user.roles.some((entry) => ['BUYER', 'VENDOR'].includes(entry.role.name))
  ) {
    throw new HttpError(404, 'Profil marketplace tidak ditemukan.');
  }
  return user;
}

async function profile(id, query) {
  const user = await findMember(id);
  const member = serializeMember(user);
  const page = query.page || 1;
  const limit = 12;
  const empty = { items: [], meta: { page, total: 0, totalPages: 0 } };
  if (member.role !== 'VENDOR') return { member, listings: empty };
  const config = await marketplaceConfig.ensureConfig();
  if (config.sellerKybRequired && !member.verified) return { member, listings: empty };
  const where = {
    ownerId: id,
    status: 'ACTIVE',
    category: { is: { status: 'ACTIVE' } },
    ...(query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {})
  };
  const total = await prisma.asset.count({ where });
  const assets = await prisma.asset.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: (page - 1) * limit,
    take: limit,
    select: {
      id: true,
      name: true,
      metadata: true,
      category: { select: { name: true, durationUnit: true } },
      media: {
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        take: 1,
        select: { storageUrl: true, thumbnailStorageUrl: true }
      },
      availabilities: {
        where: { status: 'AVAILABLE', endAt: { gt: new Date() }, priceAmount: { not: null } },
        orderBy: { priceAmount: 'asc' },
        take: 1,
        select: { priceAmount: true, currency: true }
      }
    }
  });
  return {
    member,
    listings: {
      items: assets.map((asset) => {
        const slot = asset.availabilities[0];
        const media = asset.media[0];
        const amount = slot?.priceAmount ?? asset.metadata?.rentalPricing?.unitPriceAmount;
        return {
          id: asset.id,
          name: asset.name,
          category: asset.category.name,
          durationUnit: asset.category.durationUnit,
          price: amount == null ? null : Number(amount),
          currency: slot?.currency || config.defaultCurrency,
          image: media ? toPublicUploadPath(media.thumbnailStorageUrl || media.storageUrl) : null,
          hasAvailability: Boolean(slot)
        };
      }),
      meta: { page, total, totalPages: Math.ceil(total / limit) }
    }
  };
}

module.exports = { findMember, memberSelect, profile, serializeMember };
