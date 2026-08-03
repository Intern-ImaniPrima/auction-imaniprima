process.env.AUTH_EMAIL_OUTBOX_ENCRYPTION_SECRET =
  'integration-test-auth-email-outbox-encryption-secret';

jest.mock('../src/modules/auth/auth-email.service', () => ({
  sendEmailVerification: jest.fn(),
  sendPasswordReset: jest.fn()
}));

const crypto = require('crypto');

const prisma = require('../src/config/prisma');
const {
  AUTH_EMAIL_OUTBOX_STATUSES
} = require('../src/constants/auth-email');
const {
  decryptToken
} = require('../src/modules/auth/auth-email-outbox-crypto');
const authEmailService = require('../src/modules/auth/auth-email.service');
const {
  enqueueEmailVerification,
  publishPendingAuthEmails
} = require('../src/modules/auth/auth-email-outbox.service');

const fixture = {
  userId: crypto.randomUUID(),
  email: `auth-outbox-${crypto.randomUUID()}@example.test`
};

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

describe('PostgreSQL auth email outbox', () => {
  beforeAll(async () => {
    await prisma.user.create({
      data: {
        id: fixture.userId,
        name: 'Auth Outbox Integration User',
        email: fixture.email,
        passwordHash: 'integration-test-only',
        status: 'ACTIVE'
      }
    });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    authEmailService.sendEmailVerification.mockResolvedValue({
      provider: 'preview',
      messageId: '<auth-email-outbox-integration@example.test>'
    });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: {
        id: fixture.userId
      }
    });
    await prisma.$disconnect();
  });

  it('persists encrypted token material and permits only one concurrent publisher to send it', async () => {
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    const queued = await enqueueEmailVerification({
      user: {
        id: fixture.userId,
        name: 'Auth Outbox Integration User',
        email: fixture.email
      },
      token,
      tokenHash: hashToken(token),
      expiresAt
    });
    const pendingEvent = await prisma.authEmailOutboxEvent.findUnique({
      where: {
        id: queued.eventId
      },
      include: {
        emailVerificationToken: true
      }
    });

    expect(pendingEvent.status).toBe(AUTH_EMAIL_OUTBOX_STATUSES.PENDING);
    expect(pendingEvent.encryptedToken).not.toContain(token);
    expect(decryptToken(pendingEvent.encryptedToken)).toBe(token);
    expect(pendingEvent.emailVerificationToken.tokenHash).toBe(hashToken(token));

    const publisherOptions = {
      batchSize: 10,
      leaseMs: 30_000,
      retryDelayMs: 1000,
      maxRetryDelayMs: 60_000,
      maxAttempts: 3,
      eventIds: [queued.eventId]
    };
    const results = await Promise.all([
      publishPendingAuthEmails(publisherOptions),
      publishPendingAuthEmails(publisherOptions)
    ]);
    const sentEvent = await prisma.authEmailOutboxEvent.findUnique({
      where: {
        id: queued.eventId
      }
    });

    expect(authEmailService.sendEmailVerification).toHaveBeenCalledTimes(1);
    expect(authEmailService.sendEmailVerification).toHaveBeenCalledWith(
      expect.objectContaining({
        to: fixture.email,
        token,
        outboxEventId: queued.eventId
      })
    );
    expect(results.reduce((total, result) => total + result.sent, 0)).toBe(1);
    expect(sentEvent).toMatchObject({
      status: AUTH_EMAIL_OUTBOX_STATUSES.SENT,
      attemptCount: 1,
      messageId: '<auth-email-outbox-integration@example.test>',
      lockToken: null,
      lockedAt: null
    });
    expect(sentEvent.sentAt).toBeInstanceOf(Date);
  });
});
