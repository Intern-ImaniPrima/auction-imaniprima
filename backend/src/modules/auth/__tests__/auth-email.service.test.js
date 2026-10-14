const {
  buildActionUrl,
  buildEmailVerificationMessage,
  createAuthEmailService,
  getConfigurationStatus
} = require('../auth-email.service');

function createConfig(overrides = {}) {
  return {
    frontendBaseUrl: 'https://marketplace.example.com/app',
    mailProvider: 'preview',
    mailFromName: 'Imani Marketplace',
    mailFromAddress: 'no-reply@example.com',
    mailReplyTo: null,
    smtpHost: null,
    smtpPort: 587,
    smtpSecure: false,
    smtpUser: null,
    smtpPassword: null,
    smtpConnectionTimeoutMs: 10_000,
    smtpSocketTimeoutMs: 20_000,
    ...overrides
  };
}

describe('Auth email service', () => {
  it('builds an environment-aware action URL without exposing data outside query params', () => {
    const actionUrl = buildActionUrl(createConfig(), '/auth/reset-password', 'reset+token/value');

    expect(actionUrl).toBe(
      'https://marketplace.example.com/app/auth/reset-password?token=reset%2Btoken%2Fvalue'
    );
  });

  it('returns a local preview without opening an SMTP connection', async () => {
    const mailer = {
      createTransport: jest.fn()
    };
    const service = createAuthEmailService(createConfig(), mailer);
    const expiresAt = new Date('2026-07-29T09:00:00.000Z');

    const result = await service.sendPasswordReset({
      to: 'buyer@example.com',
      name: 'Buyer Example',
      token: 'reset-token',
      expiresAt
    });

    expect(result).toMatchObject({
      provider: 'preview',
      messageId: null,
      purpose: 'PASSWORD_RESET',
      actionUrl: 'https://marketplace.example.com/app/auth/reset-password?token=reset-token'
    });
    expect(mailer.createTransport).not.toHaveBeenCalled();
  });

  it('sends a verification email through a reusable SMTP transport', async () => {
    const sendMail = jest.fn().mockResolvedValue({
      messageId: 'smtp-message-1'
    });
    const mailer = {
      createTransport: jest.fn().mockReturnValue({
        sendMail
      })
    };
    const config = createConfig({
      mailProvider: 'smtp',
      smtpHost: 'smtp.example.com',
      smtpPort: 465,
      smtpSecure: true,
      smtpUser: 'smtp-user',
      smtpPassword: 'smtp-password',
      mailReplyTo: 'support@example.com'
    });
    const service = createAuthEmailService(config, mailer);
    const payload = {
      to: 'seller@example.com',
      name: 'Seller Example',
      token: 'verification-token',
      expiresAt: new Date('2026-07-30T09:00:00.000Z'),
      outboxEventId: '11111111-1111-4111-8111-111111111111'
    };

    const firstResult = await service.sendEmailVerification(payload);
    await service.sendEmailVerification(payload);

    expect(mailer.createTransport).toHaveBeenCalledTimes(1);
    expect(mailer.createTransport).toHaveBeenCalledWith({
      host: 'smtp.example.com',
      port: 465,
      secure: true,
      requireTLS: false,
      connectionTimeout: 10_000,
      socketTimeout: 20_000,
      auth: {
        user: 'smtp-user',
        pass: 'smtp-password'
      }
    });
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: {
          name: 'Imani Marketplace',
          address: 'no-reply@example.com'
        },
        replyTo: 'support@example.com',
        to: 'seller@example.com',
        messageId: '<auth-email-11111111-1111-4111-8111-111111111111@example.com>',
        subject: 'Verifikasi email Imani Marketplace',
        text: expect.stringContaining(
          'https://marketplace.example.com/app/auth/verify-email?token=verification-token'
        ),
        html: expect.stringContaining('Verifikasi email')
      })
    );
    expect(firstResult).toMatchObject({
      provider: 'smtp',
      messageId: 'smtp-message-1',
      purpose: 'EMAIL_VERIFICATION'
    });
  });

  it('requires encrypted SMTP transport in public production', async () => {
    const mailer = {
      createTransport: jest.fn().mockReturnValue({ sendMail: jest.fn().mockResolvedValue({}) })
    };
    const service = createAuthEmailService(
      createConfig({
        nodeEnv: 'production',
        deploymentProfile: 'public',
        mailProvider: 'smtp',
        smtpHost: 'smtp.example.com'
      }),
      mailer
    );
    await service.sendPasswordReset({
      to: 'buyer@example.com',
      name: 'Buyer',
      token: 'opaque',
      expiresAt: new Date(Date.now() + 60_000)
    });
    expect(mailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ requireTLS: true, secure: false })
    );
  });

  it('escapes a user name before inserting it into HTML email', () => {
    const message = buildEmailVerificationMessage(createConfig(), {
      name: '<script>alert("x")</script>',
      token: 'verification-token',
      expiresAt: new Date('2026-07-30T09:00:00.000Z')
    });

    expect(message.html).not.toContain('<script>alert("x")</script>');
    expect(message.html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  });

  it('reports unsupported and incomplete SMTP configuration', () => {
    expect(
      getConfigurationStatus(
        createConfig({
          mailProvider: 'unknown'
        })
      )
    ).toMatchObject({
      status: 'error',
      reason: 'unsupported_provider'
    });

    expect(
      getConfigurationStatus(
        createConfig({
          mailProvider: 'smtp',
          smtpHost: null,
          smtpUser: 'smtp-user',
          smtpPassword: null
        })
      )
    ).toMatchObject({
      status: 'error',
      reason: 'incomplete_configuration',
      missing: expect.arrayContaining(['SMTP_HOST', 'SMTP_USER_SMTP_PASSWORD_PAIR'])
    });
  });

  it('rejects an invalid frontend URL before sending', async () => {
    const service = createAuthEmailService(
      createConfig({
        frontendBaseUrl: 'not-a-url'
      }),
      {
        createTransport: jest.fn()
      }
    );

    await expect(
      service.sendPasswordReset({
        to: 'buyer@example.com',
        name: 'Buyer Example',
        token: 'reset-token',
        expiresAt: new Date('2026-07-30T09:00:00.000Z')
      })
    ).rejects.toMatchObject({
      code: 'AUTH_EMAIL_CONFIGURATION_INVALID'
    });
  });
});
