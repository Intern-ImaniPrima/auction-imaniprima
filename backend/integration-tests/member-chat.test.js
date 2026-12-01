const { randomUUID } = require('node:crypto');
const request = require('supertest');
const prisma = require('../src/config/prisma');
const { assertFixtureDatabase } = require('./support/fixture-roles');
const app = require('../src/app');
const { signAccessToken } = require('../src/modules/auth/token.service');
const chat = require('../src/modules/chat/chat.service');
const ids = { buyer: randomUUID(), seller: randomUUID(), other: randomUUID(), unrelated: randomUUID() };
const tokens = {};
const auth = (name) => ({ userId: ids[name], roles: [name === 'seller' ? 'VENDOR' : 'BUYER'] });
const send = (id, name, body, extra = {}) =>
  request(app)
    .post(`/api/v1/chat/${id}/messages`)
    .auth(tokens[name], { type: 'bearer' })
    .send({ clientMessageId: randomUUID(), body, ...extra });
let conversationId;
let listingId;
let categoryId;
let locationTypeId;

async function runContendedChatOperations(userId, operations) {
  let markReady;
  let rejectReady;
  let release;
  const ready = new Promise((resolve, reject) => {
    markReady = resolve;
    rejectReady = reject;
  });
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const holder = prisma.$transaction(
    async (tx) => {
      const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = CAST(${userId} AS uuid) FOR UPDATE`;
      markReady(pid);
      await gate;
    },
    { maxWait: 10000, timeout: 15000 }
  );
  const holderDone = holder.then(
    () => ({ status: 'fulfilled' }),
    (reason) => {
      rejectReady(reason);
      return { status: 'rejected', reason };
    }
  );
  let attempts = Promise.resolve([]);
  let results;
  let holderResult;
  try {
    const holderPid = await ready;
    attempts = Promise.allSettled(operations.map((operation) => Promise.resolve().then(operation)));
    const deadline = Date.now() + 2000;
    let waitingCount = 0;
    while (Date.now() < deadline) {
      // Follow queued row-lock waiters as well as direct blockers of this fixture's holder.
      const [observed] = await prisma.$queryRaw`
        WITH RECURSIVE blocked(pid) AS (
          SELECT a.pid FROM pg_stat_activity a
          WHERE a.datname = current_database()
            AND CAST(${holderPid} AS int) = ANY(pg_blocking_pids(a.pid))
          UNION
          SELECT a.pid FROM pg_stat_activity a
          JOIN blocked b ON b.pid = ANY(pg_blocking_pids(a.pid))
          WHERE a.datname = current_database()
        )
        SELECT COUNT(DISTINCT a.pid)::int AS "waitingCount"
        FROM pg_stat_activity a JOIN blocked b ON b.pid = a.pid
        WHERE a.wait_event_type = 'Lock'
          AND a.query ILIKE '%FROM "users"%FOR UPDATE%'
      `;
      waitingCount = observed.waitingCount;
      if (waitingCount === operations.length) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (waitingCount !== operations.length) {
      throw new Error(`Expected ${operations.length} chat lock waiters; observed ${waitingCount}`);
    }
  } finally {
    release();
    [holderResult, results] = await Promise.all([holderDone, attempts]);
  }
  if (holderResult.status === 'rejected') throw holderResult.reason;
  return results.map((result) => {
    if (result.status === 'rejected') throw result.reason;
    return result.value;
  });
}

describe('Private marketplace chat on real PostgreSQL and authenticated HTTP', () => {
  beforeAll(async () => {
    assertFixtureDatabase();
    for (const name of Object.keys(ids)) {
      const role = await prisma.role.upsert({
        where: { name: name === 'seller' ? 'VENDOR' : 'BUYER' },
        update: {},
        create: { name: name === 'seller' ? 'VENDOR' : 'BUYER' }
      });
      await prisma.user.create({
        data: {
          id: ids[name],
          name: `Chat QA ${name}`,
          email: `chat-${ids[name]}@example.test`,
          passwordHash: 'not-login-enabled-fixture',
          verificationStatus: 'VERIFIED',
          emailVerifiedAt: new Date(),
          roles: { create: { roleId: role.id } }
        }
      });
      const session = await prisma.refreshToken.create({
        data: { userId: ids[name], tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600000) }
      });
      tokens[name] = signAccessToken({ id: ids[name] }, session.id);
    }
    const category = await prisma.category.create({
      data: { name: 'Chat QA', slug: `chat-${randomUUID()}`, durationUnit: 'hour', status: 'ACTIVE' }
    });
    categoryId = category.id;
    const listing = await prisma.asset.create({
      data: {
        name: 'Chat Rental QA',
        ownerId: ids.seller,
        categoryId,
        baseLocation: 'Jakarta',
        assetType: 'OTHER',
        status: 'ACTIVE'
      }
    });
    listingId = listing.id;
  });
  afterAll(async () => {
    const participants = Object.values(ids);
    await prisma.chatMessage.deleteMany({ where: { senderId: { in: participants } } });
    await prisma.chatConversation.deleteMany({
      where: { OR: [{ buyerId: { in: participants } }, { sellerId: { in: participants } }] }
    });
    await prisma.rentalOrder.deleteMany({ where: { vendorId: ids.seller } });
    await prisma.order.deleteMany({ where: { vendorId: ids.seller } });
    await prisma.bid.deleteMany({ where: { bidderId: ids.seller } });
    await prisma.auction.deleteMany({ where: { creatorId: ids.buyer } });
    await prisma.assetAvailability.deleteMany({ where: { asset: { ownerId: ids.seller } } });
    await prisma.asset.deleteMany({ where: { ownerId: ids.seller } });
    await prisma.serviceRequest.deleteMany({ where: { buyerId: ids.buyer } });
    if (categoryId) await prisma.category.delete({ where: { id: categoryId } });
    if (locationTypeId) await prisma.attributeType.delete({ where: { id: locationTypeId } });
    await prisma.user.deleteMany({ where: { id: { in: participants } } });
    await prisma.$disconnect();
  });
  it('requires authentication for chat and profiles', async () => {
    expect((await request(app).get('/api/v1/chat')).status).toBe(401);
    expect((await request(app).get(`/api/v1/members/${ids.seller}`)).status).toBe(401);
  });
  it('creates a reverse request without duplicate Location input and derives it from the validated address', async () => {
    const type = await prisma.attributeType.create({
      data: { code: `LOCATION_${randomUUID()}`, name: 'Location', valueType: 'LOCATION' }
    });
    locationTypeId = type.id;
    const attribute = await prisma.categoryAttribute.create({
      data: { categoryId, attributeTypeId: type.id, label: 'Location', isRequired: true }
    });
    const regions = {
      provinces: [{ code: '31', name: 'DKI Jakarta' }],
      'regencies/31': [{ code: '31.71', name: 'Jakarta Pusat' }],
      'districts/31.71': [{ code: '31.71.01', name: 'Gambir' }],
      'villages/31.71.01': [{ code: '31.71.01.1001', name: 'Melati' }]
    };
    const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (url) => ({
      ok: true,
      json: async () => ({
        data: regions[String(url).replace('https://wilayah.id/api/', '').replace('.json', '')]
      })
    }));
    try {
      const result = await request(app)
        .post('/api/v1/service-requests')
        .auth(tokens.buyer, { type: 'bearer' })
        .send({
          categoryId,
          requestType: 'OTHER',
          title: 'Rapat QA lokasi',
          description: 'Kebutuhan ruang rapat',
          startAt: '2099-10-19T02:00:00Z',
          endAt: '2099-10-19T10:00:00Z',
          currency: 'IDR',
          maxBudget: 500000,
          address: {
            provinceCode: '31',
            regencyCode: '31.71',
            districtCode: '31.71.01',
            villageCode: '31.71.01.1001',
            street: 'Private Jalan Contoh 12'
          }
        });
      expect(result.status).toBe(201);
      expect(
        result.body.data.requestedAttributeValues.find((value) => value.categoryAttributeId === attribute.id)
          .value
      ).toBe('Melati, Gambir, Jakarta Pusat');
    } finally {
      fetchSpy.mockRestore();
    }
  });
  it('returns a minimal member profile, never email or wallet', async () => {
    const result = await request(app)
      .get(`/api/v1/members/${ids.buyer}`)
      .auth(tokens.seller, { type: 'bearer' });
    expect(result.status).toBe(200);
    expect(Object.keys(result.body.data.member).sort()).toEqual(
      ['id', 'name', 'role', 'verified', 'joinedAt'].sort()
    );
    expect(result.body.data.listings.items).toEqual([]);
  });
  it('resumes one conversation under concurrent starts', async () => {
    const result = await runContendedChatOperations(
      ids.buyer,
      Array.from({ length: 3 }, () => () => chat.start(auth('buyer'), { memberId: ids.seller }))
    );
    conversationId = result[0].id;
    expect(new Set(result.map((row) => row.id)).size).toBe(1);
    expect(await prisma.chatConversation.count({ where: { buyerId: ids.buyer, sellerId: ids.seller } })).toBe(
      1
    );
  });
  it('prevents unsolicited seller initiation without a relevant request/order', async () => {
    const result = await request(app)
      .post('/api/v1/chat')
      .auth(tokens.seller, { type: 'bearer' })
      .send({ memberId: ids.unrelated });
    expect(result.status).toBe(403);
  });
  it('rejects self and same-role conversations', async () => {
    expect(
      (
        await request(app)
          .post('/api/v1/chat')
          .auth(tokens.buyer, { type: 'bearer' })
          .send({ memberId: ids.buyer })
      ).status
    ).toBe(400);
    expect(
      (
        await request(app)
          .post('/api/v1/chat')
          .auth(tokens.buyer, { type: 'bearer' })
          .send({ memberId: ids.other })
      ).status
    ).toBe(403);
  });
  it('sends a context listing and deduplicates concurrent retries', async () => {
    const payload = { clientMessageId: randomUUID(), body: 'Is this available?', listingId };
    const rows = await runContendedChatOperations(
      ids.buyer,
      Array.from({ length: 3 }, () => () => chat.send(auth('buyer'), conversationId, payload))
    );
    expect(new Set(rows.map((row) => row.id)).size).toBe(1);
    expect(rows[0].listingName).toBe('Chat Rental QA');
    expect(await prisma.chatMessage.count({ where: { conversationId } })).toBe(1);
    await expect(
      chat.send(auth('buyer'), conversationId, { ...payload, body: 'Changed text' })
    ).rejects.toMatchObject({ statusCode: 409 });
  });
  it('shows unread messages and only reads through a known message', async () => {
    const inbox = await chat.list(auth('seller'), {});
    expect(inbox.unread).toBe(1);
    const page = await chat.messages(auth('seller'), conversationId, {});
    expect(page.items).toHaveLength(1);
    await expect(chat.markRead(auth('seller'), conversationId, 2147483647)).rejects.toMatchObject({
      statusCode: 400
    });
    await chat.markRead(auth('seller'), conversationId, page.items[0].sequence);
    expect((await chat.list(auth('seller'), {})).unread).toBe(0);
    expect((await chat.messages(auth('buyer'), conversationId, {})).items[0].readAt).not.toBeNull();
  });
  it('denies every guessed-id operation by a third party', async () => {
    expect(
      (
        await request(app)
          .get(`/api/v1/chat/${conversationId}/messages`)
          .auth(tokens.other, { type: 'bearer' })
      ).status
    ).toBe(404);
    expect((await send(conversationId, 'other', 'Intrusion')).status).toBe(404);
    expect(
      (
        await request(app)
          .patch(`/api/v1/chat/${conversationId}/read`)
          .auth(tokens.other, { type: 'bearer' })
          .send({ through: 1 })
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .patch(`/api/v1/chat/${conversationId}/block`)
          .auth(tokens.other, { type: 'bearer' })
          .send({ blocked: true })
      ).status
    ).toBe(404);
    expect((await chat.list(auth('other'), {})).items).toEqual([]);
  });
  it('blocks both directions, retains history, and does not allow the other party to unblock', async () => {
    await chat.block(auth('seller'), conversationId, true);
    expect((await send(conversationId, 'buyer', 'Blocked')).status).toBe(409);
    await chat.block(auth('buyer'), conversationId, false);
    expect((await send(conversationId, 'seller', 'Still blocked')).status).toBe(409);
    expect((await chat.messages(auth('buyer'), conversationId, {})).items.length).toBeGreaterThan(0);
    await chat.block(auth('seller'), conversationId, false);
    expect((await send(conversationId, 'seller', 'Available, please select dates.')).status).toBe(201);
  });
  it('rejects inactive or foreign listing context', async () => {
    expect((await send(conversationId, 'buyer', 'Wrong listing', { listingId: randomUUID() })).status).toBe(
      400
    );
    await prisma.asset.update({ where: { id: listingId }, data: { status: 'INACTIVE' } });
    expect((await send(conversationId, 'buyer', 'Inactive listing', { listingId })).status).toBe(400);
  });
  it('rejects suspended recipients and hides their public profiles', async () => {
    await prisma.user.update({ where: { id: ids.seller }, data: { status: 'SUSPENDED' } });
    expect((await send(conversationId, 'buyer', 'Suspended')).status).toBe(409);
    expect(
      (await request(app).get(`/api/v1/members/${ids.seller}`).auth(tokens.buyer, { type: 'bearer' })).status
    ).toBe(404);
    await prisma.user.update({ where: { id: ids.seller }, data: { status: 'ACTIVE' } });
  });
  it('attaches only an order of these two participants and labels it with the listing', async () => {
    const start = new Date(Date.now() + 7 * 86400000);
    const end = new Date(start.getTime() + 86400000);
    const rental = async (buyerId, dayOffset = 0) => {
      const from = new Date(start.getTime() + dayOffset * 86400000);
      const until = new Date(end.getTime() + dayOffset * 86400000);
      const availability = await prisma.assetAvailability.create({
        data: {
          assetId: listingId,
          status: 'RESERVED',
          startAt: from,
          endAt: until,
          priceAmount: 500000,
          currency: 'IDR'
        }
      });
      return prisma.rentalOrder.create({
        data: {
          buyerId,
          vendorId: ids.seller,
          assetId: listingId,
          availabilityId: availability.id,
          bookingStartAt: from,
          bookingEndAt: until,
          unitPriceAmount: 500000,
          durationUnit: 'day',
          billableUnits: 1,
          priceAmount: 500000,
          currency: 'IDR',
          status: 'CONFIRMED',
          specificationSnapshot: { version: 1 },
          confirmedAt: new Date()
        }
      });
    };
    const own = await rental(ids.buyer);
    const foreign = await rental(ids.other, 1);
    const clientMessageId = randomUUID();
    const accepted = await send(conversationId, 'buyer', 'Soal pesanan ini', {
      clientMessageId,
      order: { type: 'RENTAL_ORDER', id: own.id }
    });
    expect(accepted.status).toBe(201);
    expect(accepted.body.data).toMatchObject({
      orderType: 'RENTAL_ORDER',
      orderId: own.id,
      orderLabel: 'Chat Rental QA',
      listingId: null
    });
    const retry = await send(conversationId, 'buyer', 'Soal pesanan ini', {
      clientMessageId,
      order: { type: 'RENTAL_ORDER', id: own.id }
    });
    expect(retry.status).toBe(201);
    expect(retry.body.data.id).toBe(accepted.body.data.id);
    const changedType = await send(conversationId, 'buyer', 'Soal pesanan ini', {
      clientMessageId,
      order: { type: 'AUCTION_ORDER', id: own.id }
    });
    expect(changedType.status).toBe(409);
    const rejected = await send(conversationId, 'buyer', 'Pesanan orang lain', {
      order: { type: 'RENTAL_ORDER', id: foreign.id }
    });
    expect(rejected.status).toBe(400);
    expect(rejected.body.message).toBe('Pesanan tidak terkait dengan percakapan ini.');
    const both = await send(conversationId, 'buyer', 'Dua konteks', {
      listingId,
      order: { type: 'RENTAL_ORDER', id: own.id }
    });
    expect(both.status).toBe(400);
    const page = await chat.messages(auth('seller'), conversationId, {});
    expect(page.items.at(-1)).toMatchObject({ orderId: own.id, orderLabel: 'Chat Rental QA' });
  });
  it('attaches a reverse-auction order for both parties but never for an outsider', async () => {
    const startAt = new Date(Date.now() + 14 * 86400000);
    const endAt = new Date(startAt.getTime() + 3600000);
    const auction = await prisma.auction.create({
      data: {
        creatorId: ids.buyer,
        title: 'Reverse context QA',
        auctionType: 'REVERSE',
        startAt,
        endAt,
        startingPrice: 500000
      }
    });
    const bid = await prisma.bid.create({
      data: { auctionId: auction.id, bidderId: ids.seller, assetId: listingId, amount: 500000 }
    });
    const slot = await prisma.assetAvailability.create({
      data: { assetId: listingId, status: 'RESERVED', startAt, endAt, priceAmount: 500000 }
    });
    const order = await prisma.order.create({
      data: {
        orderType: 'REVERSE_AUCTION',
        auctionId: auction.id,
        winningBidId: bid.id,
        buyerId: ids.buyer,
        vendorId: ids.seller,
        assetId: listingId,
        availabilityId: slot.id,
        bookingStartAt: startAt,
        bookingEndAt: endAt,
        unitPriceAmount: 500000,
        durationUnit: 'auction',
        billableUnits: 1,
        amount: 500000,
        specificationSnapshot: { version: 1 }
      }
    });
    for (const name of ['buyer', 'seller']) {
      const accepted = await send(conversationId, name, 'Konfirmasi pesanan lelang', {
        order: { type: 'AUCTION_ORDER', id: order.id }
      });
      expect(accepted.status).toBe(201);
      expect(accepted.body.data).toMatchObject({
        orderId: order.id,
        orderType: 'AUCTION_ORDER',
        orderLabel: 'Reverse context QA'
      });
    }
    expect(
      (
        await send(conversationId, 'other', 'Tidak berhak', {
          order: { type: 'AUCTION_ORDER', id: order.id }
        })
      ).status
    ).toBe(404);
    const otherConversation = await chat.start(auth('other'), { memberId: ids.seller });
    expect(
      (
        await request(app)
          .get(`/api/v1/chat/${otherConversation.id}/messages`)
          .auth(tokens.other, { type: 'bearer' })
      ).status
    ).toBe(200);
    for (const name of ['other', 'seller']) {
      const clientMessageId = randomUUID();
      const rejected = await send(otherConversation.id, name, 'Pesanan di percakapan lain', {
        clientMessageId,
        order: { type: 'AUCTION_ORDER', id: order.id }
      });
      expect(rejected.status).toBe(400);
      expect(rejected.body.message).toBe('Pesanan tidak terkait dengan percakapan ini.');
      expect(
        await prisma.chatMessage.count({
          where: { conversationId: otherConversation.id, senderId: ids[name], clientMessageId }
        })
      ).toBe(0);
    }
  });
  it('paginates bounded message history without duplicates', async () => {
    const previousCount = await prisma.chatMessage.count({ where: { conversationId } });
    await prisma.chatMessage.createMany({
      data: Array.from({ length: 55 }, (_, index) => ({
        conversationId,
        senderId: ids.buyer,
        clientMessageId: randomUUID(),
        body: `History ${index}`
      }))
    });
    const latest = await chat.messages(auth('seller'), conversationId, {});
    expect(latest.items).toHaveLength(50);
    expect(latest.nextBefore).not.toBeNull();
    const older = await chat.messages(auth('seller'), conversationId, { before: latest.nextBefore });
    expect(older.items.length).toBeGreaterThan(0);
    expect(new Set([...older.items, ...latest.items].map((row) => row.id)).size).toBe(previousCount + 55);
  });
  it('enforces per-sender rate limits across conversations', async () => {
    expect((await send(conversationId, 'buyer', 'Too many')).status).toBe(429);
  });
});
