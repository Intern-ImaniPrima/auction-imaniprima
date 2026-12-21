const { randomUUID } = require('node:crypto');
const request = require('supertest');
const prisma = require('../src/config/prisma');
const app = require('../src/app');
const { assertFixtureDatabase, assignFixtureRoles } = require('./support/fixture-roles');
const { signAccessToken } = require('../src/modules/auth/token.service');
const { deleteStoredFile } = require('../src/utils/file-storage');

const tokens = new Map();
const pdf = Buffer.from('%PDF-1.4\n% Synthetic verification fixture\n%%EOF\n');
const fileOptions = { filename: 'qa-sample.pdf', contentType: 'application/pdf' };
let actors;

beforeAll(async () => {
  assertFixtureDatabase();
  actors = ['BUYER', 'BUYER', 'ADMIN'].map((role) => ({ role, id: randomUUID() }));
  await prisma.user.createMany({
    data: actors.map(({ id }) => ({
      id,
      name: 'Verification QA',
      email: `${id}@example.test`,
      passwordHash: 'integration-only'
    }))
  });
  await assignFixtureRoles(
    prisma,
    actors.map(({ id, role }) => [id, role])
  );
  for (const { id } of actors) {
    const session = await prisma.refreshToken.create({
      data: { userId: id, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600000) }
    });
    tokens.set(id, signAccessToken({ id }, session.id));
  }
});

afterAll(async () => {
  const ids = actors?.map(({ id }) => id) || [];
  const records = await prisma.verificationRequest.findMany({
    where: { userId: { in: ids } },
    include: { attachments: true }
  });
  for (const record of records) {
    for (const document of [record, ...record.attachments]) await deleteStoredFile(document.documentUrl);
  }
  await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } });
  await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

const as = (actor) => ({ type: 'bearer', value: tokens.get(actor.id) });

it('stores typed documents together, and downloads only for the owner or Admin', async () => {
  const [owner, outsider, admin] = actors.map(as);
  const upload = () =>
    request(app)
      .post('/api/v1/verifications/upload')
      .auth(owner.value, owner)
      .field('documentType', 'PERSONAL_ID')
      .attach('document', pdf, fileOptions);
  const invalid = await upload().attach('attachments', pdf, fileOptions);
  expect(invalid.status).toBe(400);
  const submitted = await upload()
    .field('attachmentTypes', 'TAX_DOCUMENT')
    .attach('attachments', pdf, fileOptions)
    .field('attachmentTypes', 'OTHER')
    .attach('attachments', pdf, fileOptions);
  expect(submitted.status).toBe(201);
  const { id, attachments } = submitted.body.data;
  expect(attachments.map((item) => item.documentType)).toEqual(['TAX_DOCUMENT', 'OTHER']);
  expect(attachments[0]).not.toHaveProperty('documentUrl');
  const download = `/api/v1/verifications/${id}/documents/${attachments[0].id}`;
  expect((await request(app).get(download).auth(outsider.value, outsider)).status).toBe(403);
  for (const actor of [owner, admin]) {
    const response = await request(app).get(download).auth(actor.value, actor);
    expect(response.status).toBe(200);
    expect(response.headers['content-disposition']).toContain('attachment');
  }
  const reviewed = await request(app)
    .patch(`/api/v1/verifications/${id}/review`)
    .auth(admin.value, admin)
    .send({ decision: 'REJECT', reviewNote: 'Sample test decision' });
  expect(reviewed.status).toBe(200);
  expect(reviewed.body.data.status).toBe('REJECTED');
});
