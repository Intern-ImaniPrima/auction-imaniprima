const nodemailer = require('nodemailer');

const env = require('../../config/env');
const { AUTH_EMAIL_PURPOSES } = require('../../constants/auth-email');

const MAIL_PROVIDERS = Object.freeze({
  PREVIEW: 'preview',
  SMTP: 'smtp'
});

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function normalizeBaseUrl(value) {
  const url = new URL(value);
  url.pathname = url.pathname.replace(/\/+$/, '') || '/';
  url.search = '';
  url.hash = '';
  return url;
}

function buildActionUrl(config, path, token) {
  const baseUrl = normalizeBaseUrl(config.frontendBaseUrl);
  const actionUrl = new URL(path.replace(/^\/+/, ''), `${baseUrl.toString().replace(/\/+$/, '')}/`);
  actionUrl.searchParams.set('token', token);
  return actionUrl.toString();
}

function formatExpiration(expiresAt) {
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Asia/Jakarta'
  }).format(expiresAt);
}

function buildEmailLayout({ eyebrow, title, greeting, message, actionLabel, actionUrl, expiresAt }) {
  const safeActionUrl = escapeHtml(actionUrl);
  const expiration = formatExpiration(expiresAt);
  const text = [
    greeting,
    '',
    message,
    '',
    `${actionLabel}: ${actionUrl}`,
    '',
    `Tautan berlaku sampai ${expiration} WIB dan hanya dapat digunakan satu kali.`,
    'Jika Anda tidak meminta tindakan ini, abaikan email ini.',
    '',
    'Imani Marketplace'
  ].join('\n');
  const html = `<!doctype html>
<html lang="id">
  <body style="margin:0;background:#f4f6f8;color:#182230;font-family:Arial,sans-serif">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f6f8;padding:32px 16px">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border:1px solid #d7dee5">
            <tr>
              <td style="background:#12211f;padding:22px 28px;color:#ffffff">
                <strong style="font-size:18px">Imani Marketplace</strong>
              </td>
            </tr>
            <tr>
              <td style="padding:30px 28px">
                <div style="color:#17685d;font-size:13px;font-weight:700;text-transform:uppercase">${escapeHtml(eyebrow)}</div>
                <h1 style="margin:10px 0 18px;font-size:26px;line-height:1.3">${escapeHtml(title)}</h1>
                <p style="margin:0 0 14px;font-size:16px;line-height:1.65">${escapeHtml(greeting)}</p>
                <p style="margin:0 0 24px;color:#475467;font-size:15px;line-height:1.65">${escapeHtml(message)}</p>
                <a href="${safeActionUrl}" style="display:inline-block;padding:13px 18px;background:#17685d;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none">${escapeHtml(actionLabel)}</a>
                <p style="margin:24px 0 0;color:#697586;font-size:13px;line-height:1.6">Tautan berlaku sampai ${escapeHtml(expiration)} WIB dan hanya dapat digunakan satu kali.</p>
                <p style="margin:8px 0 0;color:#697586;font-size:13px;line-height:1.6">Jika tombol tidak dapat dibuka, gunakan alamat berikut:<br><a href="${safeActionUrl}" style="color:#17685d;word-break:break-all">${safeActionUrl}</a></p>
                <p style="margin:20px 0 0;color:#697586;font-size:13px;line-height:1.6">Jika Anda tidak meminta tindakan ini, abaikan email ini.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return {
    html,
    text
  };
}

function buildEmailVerificationMessage(config, { name, token, expiresAt }) {
  const actionUrl = buildActionUrl(config, '/auth/verify-email', token);
  const content = buildEmailLayout({
    eyebrow: 'Keamanan akun',
    title: 'Verifikasi alamat email',
    greeting: `Halo ${name},`,
    message: 'Konfirmasikan alamat email untuk mengamankan akses dan pemulihan akun marketplace.',
    actionLabel: 'Verifikasi email',
    actionUrl,
    expiresAt
  });

  return {
    purpose: AUTH_EMAIL_PURPOSES.EMAIL_VERIFICATION,
    subject: 'Verifikasi email Imani Marketplace',
    actionUrl,
    ...content
  };
}

function buildPasswordResetMessage(config, { name, token, expiresAt }) {
  const actionUrl = buildActionUrl(config, '/auth/reset-password', token);
  const content = buildEmailLayout({
    eyebrow: 'Pemulihan akun',
    title: 'Buat password baru',
    greeting: `Halo ${name},`,
    message: 'Kami menerima permintaan untuk mengganti password akun Imani Marketplace Anda.',
    actionLabel: 'Buat password baru',
    actionUrl,
    expiresAt
  });

  return {
    purpose: AUTH_EMAIL_PURPOSES.PASSWORD_RESET,
    subject: 'Reset password Imani Marketplace',
    actionUrl,
    ...content
  };
}

function getConfigurationStatus(config = env) {
  const provider = String(config.mailProvider || '').toLowerCase();

  if (!Object.values(MAIL_PROVIDERS).includes(provider)) {
    return {
      status: 'error',
      provider,
      reason: 'unsupported_provider'
    };
  }

  try {
    normalizeBaseUrl(config.frontendBaseUrl);
  } catch {
    return {
      status: 'error',
      provider,
      reason: 'invalid_frontend_base_url'
    };
  }

  if (provider === MAIL_PROVIDERS.PREVIEW) {
    return {
      status: 'ok',
      provider
    };
  }

  const missing = [];

  if (!config.smtpHost) missing.push('SMTP_HOST');
  if (!Number.isInteger(config.smtpPort) || config.smtpPort <= 0) missing.push('SMTP_PORT');
  if (!config.mailFromAddress) missing.push('MAIL_FROM_ADDRESS');
  if (Boolean(config.smtpUser) !== Boolean(config.smtpPassword)) {
    missing.push('SMTP_USER_SMTP_PASSWORD_PAIR');
  }

  if (missing.length > 0) {
    return {
      status: 'error',
      provider,
      reason: 'incomplete_configuration',
      missing
    };
  }

  return {
    status: 'ok',
    provider
  };
}

function createAuthEmailService(config = env, mailer = nodemailer) {
  let transporter;

  function assertConfiguration() {
    const status = getConfigurationStatus(config);

    if (status.status !== 'ok') {
      const error = new Error(`Auth email configuration is invalid: ${status.reason}`);
      error.code = 'AUTH_EMAIL_CONFIGURATION_INVALID';
      error.details = status;
      throw error;
    }

    return status;
  }

  function getTransporter() {
    if (!transporter) {
      const transportOptions = {
        host: config.smtpHost,
        port: config.smtpPort,
        secure: config.smtpSecure,
        requireTLS: config.nodeEnv === 'production' && config.deploymentProfile === 'public',
        connectionTimeout: config.smtpConnectionTimeoutMs,
        socketTimeout: config.smtpSocketTimeoutMs
      };

      if (config.smtpUser && config.smtpPassword) {
        transportOptions.auth = {
          user: config.smtpUser,
          pass: config.smtpPassword
        };
      }

      transporter = mailer.createTransport(transportOptions);
    }

    return transporter;
  }

  async function deliver(to, message) {
    const status = assertConfiguration();

    const messageId = message.outboxEventId
      ? `<auth-email-${message.outboxEventId}@${String(config.mailFromAddress).split('@')[1] || 'imaniprima.local'}>`
      : undefined;

    if (status.provider === MAIL_PROVIDERS.PREVIEW) {
      return {
        provider: status.provider,
        messageId: messageId || null,
        purpose: message.purpose,
        actionUrl: message.actionUrl
      };
    }

    const result = await getTransporter().sendMail({
      from: {
        name: config.mailFromName,
        address: config.mailFromAddress
      },
      replyTo: config.mailReplyTo || undefined,
      to,
      messageId,
      subject: message.subject,
      text: message.text,
      html: message.html
    });

    return {
      provider: status.provider,
      messageId: result.messageId || null,
      purpose: message.purpose,
      actionUrl: message.actionUrl
    };
  }

  async function sendEmailVerification(payload) {
    assertConfiguration();
    return deliver(payload.to, {
      ...buildEmailVerificationMessage(config, payload),
      outboxEventId: payload.outboxEventId
    });
  }

  async function sendPasswordReset(payload) {
    assertConfiguration();
    return deliver(payload.to, {
      ...buildPasswordResetMessage(config, payload),
      outboxEventId: payload.outboxEventId
    });
  }

  return {
    assertConfiguration,
    getConfigurationStatus: () => getConfigurationStatus(config),
    sendEmailVerification,
    sendPasswordReset
  };
}

const authEmailService = createAuthEmailService();

module.exports = {
  ...authEmailService,
  EMAIL_PURPOSES: AUTH_EMAIL_PURPOSES,
  MAIL_PROVIDERS,
  buildActionUrl,
  buildEmailVerificationMessage,
  buildPasswordResetMessage,
  createAuthEmailService,
  getConfigurationStatus
};
