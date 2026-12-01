const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const bcrypt = require('bcrypt');
const request = require('supertest');
const { assertFixtureDatabase } = require('./support/fixture-roles');

assertFixtureDatabase();
if ((process.env.STORAGE_PROVIDER || 'local') !== 'local') {
  throw new Error('Document access tests require local fixture storage.');
}
const uploadRoot = path.join(os.tmpdir(), `auction-document-access-${crypto.randomUUID()}`);
process.env.UPLOAD_ROOT = uploadRoot;
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(32).toString('hex');
process.env.JWT_REFRESH_SECRET = crypto.randomBytes(32).toString('hex');
process.env.MFA_ENCRYPTION_SECRET = crypto.randomBytes(32).toString('hex');
process.env.MFA_ADMIN_REQUIRED = 'false';
process.env.UPLOAD_SCAN_PROVIDER = 'disabled';

const app = require('../src/app');
const prisma = require('../src/config/prisma');
const objectStorage = require('../src/utils/storage/object-storage');
const { deleteStoredFile } = require('../src/utils/file-storage');
const { VERIFICATION_DOCUMENT_TYPES } = require('../src/constants/verifications');

const password = crypto.randomBytes(24).toString('base64url');
const pdf = Buffer.from('%PDF-1.7\nSynthetic document access fixture, not personal data.\n%%EOF');
const actors = Object.fromEntries(
  ['buyer', 'seller', 'otherBuyer', 'otherSeller', 'admin'].map((name) => [
    name,
    {
      id: crypto.randomUUID(),
      role: name.toLowerCase().includes('seller') ? 'VENDOR' : name === 'admin' ? 'ADMIN' : 'BUYER'
    }
  ])
);
const fixture = Object.fromEntries(
  ['asset', 'availability', 'rental', 'request', 'auction', 'bid', 'order'].map((name) => [
    name,
    crypto.randomUUID()
  ])
);
const uploadedKeys = [];
const verification = {};
const evidence = {};
const targets = ['rentals', 'orders'];

function api(method, route, actor) {
  const operation = request(app)[method](`/api/v1/${route}`);
  return actor ? operation.set('Authorization', `Bearer ${actors[actor].token}`) : operation;
}
function deniedResponse(response, status) {
  expect(response.status).toBe(status);
  expect(response.headers.location).toBeUndefined();
  expect(response.headers['cache-control']).toContain('no-store');
  expect(response.body.success).toBe(false);
  expect(JSON.stringify(response.body)).not.toContain('%PDF');
  expect(JSON.stringify(response.body)).not.toContain('storageUrl');
  expect(JSON.stringify(response.body)).not.toContain(uploadRoot);
}
function downloadMatches(response) {
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toContain('no-store');
  expect(response.headers['content-disposition']).toMatch(/^attachment;/);
  expect(response.headers['content-type']).toMatch(/^application\/pdf/);
  expect(response.body).toEqual(pdf);
}

async function seed() {
  const passwordHash = await bcrypt.hash(password, 12);
  for (const [name, actor] of Object.entries(actors)) {
    const role = await prisma.role.upsert({
      where: { name: actor.role },
      update: {},
      create: { name: actor.role }
    });
    actor.email = `doc-access-${name}-${actor.id}@example.test`.toLowerCase();
    await prisma.user.create({
      data: {
        id: actor.id,
        name: `Document access ${name}`,
        email: actor.email,
        passwordHash,
        status: 'ACTIVE',
        verificationStatus: 'UNVERIFIED',
        emailVerifiedAt: new Date(),
        roles: { create: { roleId: role.id } }
      }
    });
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: actor.email, password })
      .expect(200);
    actor.token = login.body.data.tokens.accessToken;
  }
  const startAt = new Date(Date.now() - 60 * 60 * 1000);
  const endAt = new Date(Date.now() + 60 * 60 * 1000);
  await prisma.asset.create({
    data: {
      id: fixture.asset,
      ownerId: actors.seller.id,
      name: 'Private document integration listing',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Test location'
    }
  });
  await prisma.assetAvailability.create({
    data: {
      id: fixture.availability,
      assetId: fixture.asset,
      status: 'RESERVED',
      startAt,
      endAt,
      priceAmount: 100000,
      currency: 'IDR'
    }
  });
  await prisma.rentalOrder.create({
    data: {
      id: fixture.rental,
      buyerId: actors.buyer.id,
      vendorId: actors.seller.id,
      assetId: fixture.asset,
      availabilityId: fixture.availability,
      bookingStartAt: startAt,
      bookingEndAt: endAt,
      unitPriceAmount: 100000,
      durationUnit: 'booking',
      billableUnits: 1,
      priceAmount: 100000,
      currency: 'IDR',
      status: 'CONFIRMED',
      confirmedAt: new Date(),
      specificationSnapshot: { version: 1 }
    }
  });
  await prisma.serviceRequest.create({
    data: {
      id: fixture.request,
      buyerId: actors.buyer.id,
      requestType: 'OTHER',
      title: 'Document access reverse request',
      startAt,
      endAt,
      status: 'CLOSED'
    }
  });
  await prisma.auction.create({
    data: {
      id: fixture.auction,
      creatorId: actors.buyer.id,
      serviceRequestId: fixture.request,
      title: 'Document access reverse auction',
      auctionType: 'REVERSE',
      status: 'CLOSED',
      startAt,
      endAt,
      startingPrice: 100000
    }
  });
  await prisma.bid.create({
    data: {
      id: fixture.bid,
      auctionId: fixture.auction,
      bidderId: actors.seller.id,
      amount: 100000,
      status: 'WINNING'
    }
  });
  await prisma.order.create({
    data: {
      id: fixture.order,
      orderType: 'REVERSE_AUCTION',
      auctionId: fixture.auction,
      winningBidId: fixture.bid,
      buyerId: actors.buyer.id,
      vendorId: actors.seller.id,
      serviceRequestId: fixture.request,
      bookingStartAt: startAt,
      bookingEndAt: endAt,
      unitPriceAmount: 100000,
      durationUnit: 'auction',
      billableUnits: 1,
      amount: 100000,
      currency: 'IDR',
      status: 'CONFIRMED',
      confirmedAt: new Date(),
      specificationSnapshot: { version: 1 }
    }
  });
  for (const owner of ['buyer', 'seller']) {
    const response = await api('post', 'verifications/upload', owner)
      .field(
        'documentType',
        owner === 'buyer'
          ? VERIFICATION_DOCUMENT_TYPES.PERSONAL_ID
          : VERIFICATION_DOCUMENT_TYPES.BUSINESS_LICENSE
      )
      .attach('document', pdf, { filename: 'synthetic-verification.pdf', contentType: 'application/pdf' })
      .expect(201);
    verification[owner] = response.body.data;
  }
  for (const target of targets) {
    const id = fixture[target === 'rentals' ? 'rental' : 'order'];
    const response = await api('post', `${target}/${id}/evidence`, 'seller')
      .field('note', 'Synthetic proof only')
      .attach('evidence', pdf, { filename: 'synthetic-proof.pdf', contentType: 'application/pdf' })
      .expect(201);
    evidence[target] = response.body.data;
  }
}

async function cleanup() {
  const ids = Object.values(actors).map((actor) => actor.id);
  const references = [
    ...(
      await prisma.verificationRequest.findMany({
        where: { userId: { in: ids } },
        select: { documentUrl: true }
      })
    ).map((record) => record.documentUrl),
    ...(
      await prisma.fulfillmentEvidence.findMany({
        where: { uploaderId: { in: ids } },
        select: { storageUrl: true }
      })
    ).map((record) => record.storageUrl)
  ];
  uploadedKeys.push(...references);
  for (const storageUrl of new Set(uploadedKeys)) await deleteStoredFile(storageUrl);
  await prisma.order.deleteMany({ where: { id: fixture.order } });
  await prisma.bid.deleteMany({ where: { id: fixture.bid } });
  await prisma.auction.deleteMany({ where: { id: fixture.auction } });
  await prisma.serviceRequest.deleteMany({ where: { id: fixture.request } });
  await prisma.rentalOrder.deleteMany({ where: { id: fixture.rental } });
  await prisma.assetAvailability.deleteMany({ where: { id: fixture.availability } });
  await prisma.asset.deleteMany({ where: { id: fixture.asset } });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  expect(await prisma.user.count({ where: { id: { in: ids } } })).toBe(0);
  expect(await objectStorage.listObjects('verifications')).toHaveLength(0);
  expect(await objectStorage.listObjects('fulfillment-evidence')).toHaveLength(0);
  const resolved = await fs.realpath(uploadRoot);
  const parent = await fs.realpath(os.tmpdir());
  if (path.dirname(resolved) !== parent || !path.basename(resolved).startsWith('auction-document-access-')) {
    throw new Error('Temporary upload cleanup target failed safety checks.');
  }
  await fs.rm(resolved, { recursive: true, force: true });
}

describe('HTTP document ownership with real PostgreSQL and isolated local uploads', () => {
  beforeAll(async () => {
    await fs.mkdir(uploadRoot, { recursive: false });
    await seed();
  });
  afterAll(async () => {
    try {
      await cleanup();
    } finally {
      await prisma.$disconnect();
    }
  });

  it('retires URL-only submissions without creating a verification record', async () => {
    const before = await prisma.verificationRequest.count({ where: { userId: actors.otherBuyer.id } });
    await api('post', 'verifications', 'otherBuyer')
      .send({ documentType: 'PERSONAL_ID', documentUrl: 'https://example.test/borrowed.pdf' })
      .expect(410);
    expect(await prisma.verificationRequest.count({ where: { userId: actors.otherBuyer.id } })).toBe(before);
  });

  it('blocks legacy document download and approval but permits Admin rejection for re-upload', async () => {
    const legacy = await prisma.verificationRequest.create({
      data: {
        userId: actors.otherBuyer.id,
        documentType: 'PERSONAL_ID',
        documentUrl: 'storage://verifications/legacy-url-only.pdf'
      }
    });
    for (const actor of ['otherBuyer', 'admin']) {
      const response = await api('get', `verifications/${legacy.id}/document`, actor);
      deniedResponse(response, 409);
      expect(response.body.errors.code).toBe('VERIFICATION_REUPLOAD_REQUIRED');
    }
    deniedResponse(await api('get', `verifications/${legacy.id}/document`, 'buyer'), 403);
    await api('patch', `verifications/${legacy.id}/review`, 'admin')
      .send({ decision: 'APPROVE' })
      .expect(409);
    expect((await prisma.verificationRequest.findUniqueOrThrow({ where: { id: legacy.id } })).status).toBe(
      'PENDING'
    );
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: actors.otherBuyer.id } })).verificationStatus
    ).toBe('UNVERIFIED');
    await api('patch', `verifications/${legacy.id}/review`, 'admin')
      .send({ decision: 'REJECT', reviewNote: 'Unggah ulang dokumen melalui formulir unggahan.' })
      .expect(200);
    expect((await prisma.verificationRequest.findUniqueOrThrow({ where: { id: legacy.id } })).status).toBe(
      'REJECTED'
    );
  });

  it.each(['buyer', 'seller'])('allows only %s verification owner and Admin', async (owner) => {
    for (const actor of [owner, 'admin'])
      downloadMatches(await api('get', `verifications/${verification[owner].id}/document`, actor));
    for (const actor of ['buyer', 'seller', 'otherBuyer', 'otherSeller'].filter((actor) => actor !== owner)) {
      deniedResponse(await api('get', `verifications/${verification[owner].id}/document`, actor), 403);
    }
    deniedResponse(await api('get', `verifications/${verification[owner].id}/document`), 401);
  });
  it.each(targets)('allows buyer, selected seller and Admin to download %s proof', async (target) => {
    const id = fixture[target === 'rentals' ? 'rental' : 'order'];
    for (const actor of ['buyer', 'seller', 'admin']) {
      downloadMatches(await api('get', `${target}/${id}/evidence/${evidence[target].id}/download`, actor));
      const list = await api('get', `${target}/${id}/evidence`, actor).expect(200);
      expect(list.body.data.map((record) => record.id)).toContain(evidence[target].id);
    }
    for (const actor of ['otherBuyer', 'otherSeller']) {
      deniedResponse(
        await api('get', `${target}/${id}/evidence/${evidence[target].id}/download`, actor),
        403
      );
      deniedResponse(await api('get', `${target}/${id}/evidence`, actor), 403);
    }
    deniedResponse(await api('get', `${target}/${id}/evidence/${evidence[target].id}/download`), 401);
    deniedResponse(await api('get', `${target}/${id}/evidence`), 401);
    deniedResponse(await api('post', `${target}/${id}/evidence`).send({}), 401);
    deniedResponse(await api('delete', `${target}/${id}/evidence/${evidence[target].id}`), 401);
  });
  it.each(targets)('rejects cross-target evidence identifiers on %s even for Admin', async (target) => {
    const id = fixture[target === 'rentals' ? 'rental' : 'order'];
    const wrong = evidence[target === 'rentals' ? 'orders' : 'rentals'].id;
    for (const actor of ['buyer', 'seller', 'admin'])
      deniedResponse(await api('get', `${target}/${id}/evidence/${wrong}/download`, actor), 404);
  });
  it.each(targets)('rejects unauthorized proof upload/delete on %s without mutations', async (target) => {
    const id = fixture[target === 'rentals' ? 'rental' : 'order'];
    const before = await prisma.fulfillmentEvidence.count({ where: { uploaderId: actors.seller.id } });
    for (const actor of ['buyer', 'otherBuyer', 'otherSeller']) {
      deniedResponse(
        await api('post', `${target}/${id}/evidence`, actor)
          .field('note', 'Forbidden upload')
          .attach('evidence', pdf, { filename: 'forbidden.pdf', contentType: 'application/pdf' }),
        403
      );
      deniedResponse(await api('delete', `${target}/${id}/evidence/${evidence[target].id}`, actor), 403);
    }
    expect(await prisma.fulfillmentEvidence.count({ where: { uploaderId: actors.seller.id } })).toBe(before);
    downloadMatches(await api('get', `${target}/${id}/evidence/${evidence[target].id}/download`, 'buyer'));
  });
  it('does not expose verification or evidence via static upload URLs', async () => {
    const records = await prisma.verificationRequest.findMany({ where: { userId: actors.buyer.id } });
    const proof = await prisma.fulfillmentEvidence.findUnique({ where: { id: evidence.rentals.id } });
    for (const url of [records[0].documentUrl, proof.storageUrl]) {
      for (const actor of [undefined, 'buyer', 'admin']) {
        const operation = request(app).get(`/uploads/${objectStorage.objectKeyFromUrl(url)}`);
        if (actor) operation.set('Authorization', `Bearer ${actors[actor].token}`);
        const response = await operation.expect(404);
        expect(response.headers.location).toBeUndefined();
        expect(response.text).not.toContain('%PDF');
      }
    }
  });
  it.each(targets)(
    'allows Admin to manage %s proof but restricts seller deletion to their own uploads',
    async (target) => {
      const id = fixture[target === 'rentals' ? 'rental' : 'order'];
      const added = await api('post', `${target}/${id}/evidence`, 'admin')
        .field('note', 'Synthetic Admin proof')
        .attach('evidence', pdf, { filename: 'admin-proof.pdf', contentType: 'application/pdf' })
        .expect(201);
      const record = await prisma.fulfillmentEvidence.findUnique({ where: { id: added.body.data.id } });
      deniedResponse(await api('delete', `${target}/${id}/evidence/${record.id}`, 'seller'), 403);
      downloadMatches(await api('get', `${target}/${id}/evidence/${record.id}/download`, 'buyer'));
      await api('delete', `${target}/${id}/evidence/${record.id}`, 'admin').expect(200);
      expect(await objectStorage.statObject(record.storageUrl)).toBeNull();
      deniedResponse(await api('get', `${target}/${id}/evidence/${record.id}/download`, 'admin'), 404);
    }
  );
  it('rejects invalid UUIDs and unknown document IDs', async () => {
    deniedResponse(await api('get', 'verifications/not-a-uuid/document', 'buyer'), 400);
    deniedResponse(await api('get', `verifications/${crypto.randomUUID()}/document`, 'admin'), 404);
  });
  it('revokes document access immediately when a session or account is disabled', async () => {
    downloadMatches(await api('get', `verifications/${verification.buyer.id}/document`, 'buyer'));
    const claims = require('jsonwebtoken').decode(actors.buyer.token);
    await prisma.refreshToken.update({ where: { id: claims.sid }, data: { revokedAt: new Date() } });
    deniedResponse(await api('get', `verifications/${verification.buyer.id}/document`, 'buyer'), 401);
    downloadMatches(
      await api('get', `rentals/${fixture.rental}/evidence/${evidence.rentals.id}/download`, 'seller')
    );
    await prisma.user.update({ where: { id: actors.seller.id }, data: { status: 'SUSPENDED' } });
    deniedResponse(
      await api('get', `rentals/${fixture.rental}/evidence/${evidence.rentals.id}/download`, 'seller'),
      403
    );
  });
});
