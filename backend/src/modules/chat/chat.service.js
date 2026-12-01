const prisma = require('../../config/prisma');
const HttpError = require('../../utils/http-error');
const { findMember, memberSelect, serializeMember } = require('../members/member.service');
const { emitChatChanged } = require('../../realtime/socket');

const participants = { buyer: { select: memberSelect }, seller: { select: memberSelect } };
const transactionOptions = { maxWait: 10000 };

function membership(auth) {
  return { OR: [{ buyerId: auth.userId }, { sellerId: auth.userId }] };
}

function assertParticipant(conversation, auth) {
  if (!conversation || ![conversation.buyerId, conversation.sellerId].includes(auth.userId)) {
    throw new HttpError(404, 'Percakapan tidak ditemukan.');
  }
}

function serializeConversation(row, auth) {
  const buyer = row.buyerId === auth.userId;
  const peer = buyer ? row.seller : row.buyer;
  return {
    id: row.id,
    member: serializeMember(peer),
    lastMessageAt: row.lastMessageAt,
    blocked: row.buyerBlocked || row.sellerBlocked,
    blockedByMe: buyer ? row.buyerBlocked : row.sellerBlocked,
    available: peer.status === 'ACTIVE',
    unread: row._count?.messages || 0,
    lastMessage: row.messages?.[0] ? serializeMessage(row.messages[0]) : null
  };
}

function serializeMessage(row) {
  return {
    id: row.id,
    sequence: row.sequence,
    conversationId: row.conversationId,
    senderId: row.senderId,
    clientMessageId: row.clientMessageId,
    body: row.body,
    listingId: row.listingId,
    listingName: row.listingName,
    orderType: row.orderType || null,
    orderId: row.orderId || null,
    orderLabel: row.orderLabel || null,
    createdAt: row.createdAt,
    readAt: row.readAt
  };
}

async function lockUser(tx, userId) {
  await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = CAST(${userId} AS uuid) FOR UPDATE`;
}

async function lockConversation(tx, id, auth) {
  // Membership is checked before locking so guessing an ID cannot contend with another chat.
  assertParticipant(await tx.chatConversation.findUnique({ where: { id } }), auth);
  await tx.$queryRaw`SELECT "id" FROM "chat_conversations" WHERE "id" = CAST(${id} AS uuid) FOR UPDATE`;
  const row = await tx.chatConversation.findUnique({ where: { id }, include: participants });
  assertParticipant(row, auth);
  return row;
}

// An order can only be attached when this Buyer and Seller are its two parties.
async function resolveOrderContext(tx, conversation, reference) {
  const where = { id: reference.id, buyerId: conversation.buyerId, vendorId: conversation.sellerId };
  const row =
    reference.type === 'RENTAL_ORDER'
      ? await tx.rentalOrder.findFirst({ where, select: { id: true, asset: { select: { name: true } } } })
      : await tx.order.findFirst({ where, select: { id: true, auction: { select: { title: true } } } });
  if (!row) throw new HttpError(400, 'Pesanan tidak terkait dengan percakapan ini.');
  const name = reference.type === 'RENTAL_ORDER' ? row.asset?.name : row.auction?.title;
  return { type: reference.type, id: row.id, label: (name || 'Pesanan').slice(0, 180) };
}

async function canSellerInitiate(tx, buyerId, sellerId) {
  const rental = await tx.rentalOrder.findFirst({
    where: { buyerId, vendorId: sellerId },
    select: { id: true }
  });
  if (rental) return true;
  const order = await tx.order.findFirst({ where: { buyerId, vendorId: sellerId }, select: { id: true } });
  if (order) return true;
  const request = await tx.serviceRequest.findFirst({
    where: {
      buyerId,
      status: { in: ['OPEN', 'ON_AUCTION'] },
      startAt: { gt: new Date() },
      category: { is: { status: 'ACTIVE', assets: { some: { ownerId: sellerId, status: 'ACTIVE' } } } }
    },
    select: { id: true }
  });
  return Boolean(request);
}

async function start(auth, payload) {
  if (payload.memberId === auth.userId)
    throw new HttpError(400, 'Tidak dapat mengirim chat ke akun sendiri.');
  let result;
  try {
    result = await prisma.$transaction(async (tx) => {
      const lockOrder = [auth.userId, payload.memberId].sort();
      for (const userId of lockOrder) {
        await lockUser(tx, userId);
      }
      const me = serializeMember(await findMember(auth.userId, tx));
      const peer = serializeMember(await findMember(payload.memberId, tx));
      if (me.role === peer.role) throw new HttpError(403, 'Chat tersedia antara Buyer dan Seller.');
      const buyerId = me.role === 'BUYER' ? me.id : peer.id;
      const sellerId = me.role === 'VENDOR' ? me.id : peer.id;
      const existing = await tx.chatConversation.findUnique({
        where: { buyerId_sellerId: { buyerId, sellerId } },
        include: participants
      });
      if (existing) return existing;
      if (me.role === 'VENDOR' && !(await canSellerInitiate(tx, buyerId, sellerId))) {
        throw new HttpError(403, 'Mulai chat dari kebutuhan Buyer yang relevan atau pesanan Anda.');
      }
      const newChats = await tx.chatConversation.count({
        where: { ...membership(auth), createdAt: { gte: new Date(Date.now() - 86400000) } }
      });
      if (newChats >= 15) throw new HttpError(429, 'Batas percakapan baru tercapai. Coba kembali besok.');
      return tx.chatConversation.upsert({
        where: { buyerId_sellerId: { buyerId, sellerId } },
        update: {},
        create: { buyerId, sellerId },
        include: participants
      });
    }, transactionOptions);
  } catch (error) {
    if (error?.code !== 'P2002') throw error;
    result = await prisma.chatConversation.findFirst({
      where: {
        OR: [
          { buyerId: auth.userId, sellerId: payload.memberId },
          { buyerId: payload.memberId, sellerId: auth.userId }
        ]
      },
      include: participants
    });
    if (!result) throw error;
  }
  return serializeConversation(result, auth);
}

async function list(auth, query) {
  const page = query.page || 1;
  const where = {
    ...membership(auth),
    ...(query.unread === 'true'
      ? { messages: { some: { senderId: { not: auth.userId }, readAt: null } } }
      : {}),
    ...(query.q
      ? {
          AND: [
            {
              OR: [
                {
                  buyerId: auth.userId,
                  seller: { name: { contains: query.q, mode: 'insensitive' } }
                },
                {
                  sellerId: auth.userId,
                  buyer: { name: { contains: query.q, mode: 'insensitive' } }
                }
              ]
            }
          ]
        }
      : {})
  };
  const rows = await prisma.chatConversation.findMany({
    where,
    skip: (page - 1) * 20,
    take: 20,
    orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
    include: {
      ...participants,
      messages: { orderBy: { sequence: 'desc' }, take: 1 },
      _count: { select: { messages: { where: { senderId: { not: auth.userId }, readAt: null } } } }
    }
  });
  const total = await prisma.chatConversation.count({ where });
  const unread = await prisma.chatMessage.count({
    where: { conversation: membership(auth), senderId: { not: auth.userId }, readAt: null }
  });
  return {
    items: rows.map((row) => serializeConversation(row, auth)),
    unread,
    meta: { page, total, totalPages: Math.ceil(total / 20) }
  };
}

async function unreadCount(auth) {
  const unread = await prisma.chatMessage.count({
    where: { conversation: membership(auth), senderId: { not: auth.userId }, readAt: null }
  });
  return { unread };
}

async function messages(auth, id, query) {
  const conversation = await prisma.chatConversation.findUnique({ where: { id }, include: participants });
  assertParticipant(conversation, auth);
  const rows = await prisma.chatMessage.findMany({
    where: { conversationId: id, ...(query.before ? { sequence: { lt: query.before } } : {}) },
    orderBy: { sequence: 'desc' },
    take: 51
  });
  const hasMore = rows.length > 50;
  const page = rows.slice(0, 50).reverse();
  return {
    conversation: serializeConversation(conversation, auth),
    items: page.map(serializeMessage),
    nextBefore: hasMore ? page[0].sequence : null
  };
}

async function send(auth, id, payload) {
  const message = await prisma.$transaction(async (tx) => {
    await lockUser(tx, auth.userId);
    const conversation = await lockConversation(tx, id, auth);
    const previous = await tx.chatMessage.findUnique({
      where: {
        conversationId_senderId_clientMessageId: {
          conversationId: id,
          senderId: auth.userId,
          clientMessageId: payload.clientMessageId
        }
      }
    });
    if (previous) {
      if (
        previous.body !== payload.body ||
        previous.listingId !== (payload.listingId || null) ||
        previous.orderId !== (payload.order?.id || null) ||
        (previous.orderType || null) !== (payload.order?.type || null)
      )
        throw new HttpError(409, 'ID pengiriman sudah digunakan untuk pesan lain.');
      return { conversation, row: previous };
    }
    if (conversation.buyer.status !== 'ACTIVE' || conversation.seller.status !== 'ACTIVE')
      throw new HttpError(409, 'Akun tidak tersedia untuk menerima pesan.');
    if (conversation.buyerBlocked || conversation.sellerBlocked)
      throw new HttpError(409, 'Percakapan diblokir.');
    const recent = await tx.chatMessage.count({
      where: { senderId: auth.userId, createdAt: { gte: new Date(Date.now() - 60000) } }
    });
    if (recent >= 30) throw new HttpError(429, 'Terlalu banyak pesan. Tunggu sebentar lalu coba lagi.');
    let listing = null;
    if (payload.listingId) {
      listing = await tx.asset.findFirst({
        where: {
          id: payload.listingId,
          ownerId: conversation.sellerId,
          status: 'ACTIVE',
          category: { is: { status: 'ACTIVE' } }
        },
        select: { id: true, name: true }
      });
      if (!listing) throw new HttpError(400, 'Listing tidak tersedia di toko ini.');
    }
    const order = payload.order ? await resolveOrderContext(tx, conversation, payload.order) : null;
    const row = await tx.chatMessage.create({
      data: {
        conversationId: id,
        senderId: auth.userId,
        createdAt: new Date(),
        clientMessageId: payload.clientMessageId,
        body: payload.body,
        listingId: listing?.id || null,
        listingName: listing?.name || null,
        orderType: order?.type || null,
        orderId: order?.id || null,
        orderLabel: order?.label || null
      }
    });
    await tx.chatConversation.update({ where: { id }, data: { lastMessageAt: row.createdAt } });
    return { conversation, row };
  }, transactionOptions);
  emitChatChanged(message.conversation, 'message');
  return serializeMessage(message.row);
}

async function markRead(auth, id, through) {
  const result = await prisma.$transaction(async (tx) => {
    const conversation = await lockConversation(tx, id, auth);
    const message = await tx.chatMessage.findFirst({ where: { conversationId: id, sequence: through } });
    if (!message) throw new HttpError(400, 'Pesan yang dibaca tidak ditemukan.');
    await tx.chatMessage.updateMany({
      where: { conversationId: id, sequence: { lte: through }, senderId: { not: auth.userId }, readAt: null },
      data: { readAt: new Date() }
    });
    return conversation;
  }, transactionOptions);
  emitChatChanged(result, 'read');
  return { through };
}

async function block(auth, id, blocked) {
  const row = await prisma.$transaction(async (tx) => {
    const conversation = await lockConversation(tx, id, auth);
    return tx.chatConversation.update({
      where: { id },
      data: conversation.buyerId === auth.userId ? { buyerBlocked: blocked } : { sellerBlocked: blocked },
      include: participants
    });
  }, transactionOptions);
  emitChatChanged(row, 'block');
  return serializeConversation(row, auth);
}

module.exports = {
  assertParticipant,
  resolveOrderContext,
  block,
  list,
  markRead,
  messages,
  send,
  serializeConversation,
  serializeMessage,
  start,
  unreadCount
};
