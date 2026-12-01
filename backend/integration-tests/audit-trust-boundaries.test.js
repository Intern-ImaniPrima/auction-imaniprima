const { randomUUID } = require('node:crypto');
const prisma = require('../src/config/prisma');
const { assignFixtureRoles } = require('./support/fixture-roles');
const verification = require('../src/modules/verifications/verification.service');
const users = require('../src/modules/users/user.service');
const notifications = require('../src/modules/notifications/notification.service');
const files = require('../src/utils/file-storage');

const ids = [];
const admin = (userId) => ({ userId, roles: ['ADMIN'] });
async function identity(role = 'BUYER') {
  const id = randomUUID();
  ids.push(id);
  await prisma.user.create({
    data: {
      id,
      name: 'Trust boundary fixture',
      email: `${id}@example.test`,
      passwordHash: 'integration-test-only',
      status: 'ACTIVE',
      verificationStatus: 'UNVERIFIED'
    }
  });
  await assignFixtureRoles(prisma, [[id, role]]);
  return id;
}
const pdf = Buffer.from('%PDF-1.7\nSynthetic proof only.\n%%EOF');
const submit = (id) =>
  verification.submitWithUpload(
    id,
    {
      documentType: 'PERSONAL_ID',
      documentNumber: 'TEST-ONLY'
    },
    {
      mimetype: 'application/pdf',
      originalname: 'trust-proof.pdf',
      buffer: pdf,
      size: pdf.length
    }
  );

describe('PostgreSQL audit trust boundary regressions', () => {
  afterEach(async () => {
    jest.restoreAllMocks();
    const records = await prisma.verificationRequest.findMany({
      where: { userId: { in: ids } },
      select: { documentUrl: true }
    });
    for (const record of records) await files.deleteStoredFile(record.documentUrl);
  });
  afterAll(async () => {
    const userId = { in: ids };
    await prisma.notification.deleteMany({ where: { userId } });
    await prisma.verificationRequest.deleteMany({ where: { userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('accepts only one of two simultaneous verification submissions', async () => {
    const id = await identity();
    const result = await Promise.allSettled([submit(id), submit(id)]);
    expect(result.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(result.find((item) => item.status === 'rejected').reason).toMatchObject({ statusCode: 409 });
    expect(await prisma.verificationRequest.count({ where: { userId: id, status: 'PENDING' } })).toBe(1);
  });

  it('accepts one review and keeps account status consistent with its decision', async () => {
    const id = await identity();
    const reviewer = await identity('ADMIN');
    const pending = await submit(id);
    const result = await Promise.allSettled([
      verification.review(pending.id, reviewer, { decision: 'APPROVE' }),
      verification.review(pending.id, reviewer, {
        decision: 'REJECT',
        reviewNote: 'Dokumen perlu diperbaiki.'
      })
    ]);
    expect(result.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    const saved = await prisma.verificationRequest.findUniqueOrThrow({ where: { id: pending.id } });
    const account = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(account.verificationStatus).toBe(saved.status === 'APPROVED' ? 'VERIFIED' : 'REJECTED');
    expect(await prisma.notification.count({ where: { userId: id } })).toBe(1);
  });

  it('rolls back the decision when its notification cannot be recorded', async () => {
    const id = await identity();
    const reviewer = await identity('ADMIN');
    const pending = await submit(id);
    jest.spyOn(notifications, 'createForUser').mockRejectedValueOnce(new Error('Synthetic outbox failure'));
    await expect(verification.review(pending.id, reviewer, { decision: 'APPROVE' })).rejects.toThrow(
      'Synthetic outbox failure'
    );
    expect((await prisma.verificationRequest.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe(
      'PENDING'
    );
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).verificationStatus).toBe('PENDING');
  });

  it('does not let two Admins suspend each other in simultaneous requests', async () => {
    const a = await identity('ADMIN');
    const b = await identity('ADMIN');
    const result = await Promise.allSettled([
      users.updateStatus(b, admin(a), { status: 'SUSPENDED' }),
      users.updateStatus(a, admin(b), { status: 'SUSPENDED' })
    ]);
    expect(result.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.user.count({ where: { id: { in: [a, b] }, status: 'ACTIVE' } })).toBe(1);
  });

  it("does not let two Admins remove each other's role concurrently", async () => {
    const a = await identity('ADMIN');
    const b = await identity('ADMIN');
    const result = await Promise.allSettled([
      users.updateRoles(b, admin(a), { roles: ['BUYER'] }),
      users.updateRoles(a, admin(b), { roles: ['BUYER'] })
    ]);
    expect(result.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(
      await prisma.user.count({ where: { id: { in: [a, b] }, roles: { some: { role: { name: 'ADMIN' } } } } })
    ).toBe(1);
  });
});
