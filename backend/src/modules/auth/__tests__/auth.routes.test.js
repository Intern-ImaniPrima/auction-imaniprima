const request = require('supertest');

jest.mock('../auth.service', () => ({
  confirmEmailVerification: jest.fn(),
  forgotPassword: jest.fn(),
  login: jest.fn(),
  logout: jest.fn(),
  refresh: jest.fn(),
  register: jest.fn(),
  requestEmailVerification: jest.fn(),
  resetPassword: jest.fn()
}));

const app = require('../../../app');
const ROLES = require('../../../constants/roles');
const authService = require('../auth.service');

function createAuthResponse() {
  return {
    user: {
      id: 'user-1',
      name: 'Test User',
      email: 'test@example.com',
      phone: null,
      emailVerifiedAt: null,
      verificationStatus: 'UNVERIFIED',
      status: 'ACTIVE',
      roles: [ROLES.BUYER],
      createdAt: '2026-07-01T00:00:00.000Z'
    },
    tokens: {
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      tokenType: 'Bearer'
    }
  };
}

describe('Auth routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('registers a user with normalized email and default buyer role', async () => {
    authService.register.mockResolvedValue(createAuthResponse());

    const response = await request(app).post('/api/v1/auth/register').send({
      name: 'Test User',
      email: 'TEST@EXAMPLE.COM',
      password: 'Abcd12!?'
    });

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.message).toBe('User registered successfully');
    expect(response.body.data.tokens.accessToken).toBe('access-token');
    expect(authService.register).toHaveBeenCalledWith({
      name: 'Test User',
      email: 'test@example.com',
      password: 'Abcd12!?',
      role: ROLES.BUYER
    });
  });

  it('rejects invalid register payloads before calling the service', async () => {
    const response = await request(app).post('/api/v1/auth/register').send({
      name: 'A',
      email: 'not-an-email',
      password: 'short'
    });

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toBe('Periksa kembali isian Anda.');
    expect(authService.register).not.toHaveBeenCalled();
  });

  it('logs in a user with normalized email', async () => {
    authService.login.mockResolvedValue(createAuthResponse());

    const response = await request(app).post('/api/v1/auth/login').send({
      email: 'TEST@EXAMPLE.COM',
      password: 'password123'
    });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.message).toBe('Login successful');
    expect(authService.login).toHaveBeenCalledWith({
      email: 'test@example.com',
      password: 'password123'
    });
  });

  it('refreshes token pair', async () => {
    authService.refresh.mockResolvedValue(createAuthResponse());

    const response = await request(app).post('/api/v1/auth/refresh').send({
      refreshToken: 'refresh-token'
    });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.message).toBe('Token refreshed successfully');
    expect(authService.refresh).toHaveBeenCalledWith({
      refreshToken: 'refresh-token'
    });
  });

  it('logs out by revoking refresh token', async () => {
    authService.logout.mockResolvedValue({ revoked: true });

    const response = await request(app).post('/api/v1/auth/logout').send({
      refreshToken: 'refresh-token'
    });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.message).toBe('Logout successful');
    expect(response.body.data.revoked).toBe(true);
  });

  it('requests email verification token with normalized email', async () => {
    authService.requestEmailVerification.mockResolvedValue({
      sent: true
    });

    const response = await request(app).post('/api/v1/auth/email-verification/request').send({
      email: 'TEST@EXAMPLE.COM'
    });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('If the email can be verified, a verification link has been sent');
    expect(authService.requestEmailVerification).toHaveBeenCalledWith({
      email: 'test@example.com'
    });
  });

  it('confirms email verification token', async () => {
    authService.confirmEmailVerification.mockResolvedValue({
      verified: true,
      user: createAuthResponse().user
    });

    const response = await request(app)
      .post('/api/v1/auth/email-verification/confirm')
      .send({
        token: 'a'.repeat(64)
      });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Email verified successfully');
    expect(response.body.data.verified).toBe(true);
    expect(authService.confirmEmailVerification).toHaveBeenCalledWith({
      token: 'a'.repeat(64)
    });
  });

  it('requests password reset token with generic response', async () => {
    authService.forgotPassword.mockResolvedValue({
      sent: true
    });

    const response = await request(app).post('/api/v1/auth/password/forgot').send({
      email: 'TEST@EXAMPLE.COM'
    });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('If the email is registered, a password reset link has been sent');
    expect(authService.forgotPassword).toHaveBeenCalledWith({
      email: 'test@example.com'
    });
  });

  it('resets password with token and new password', async () => {
    authService.resetPassword.mockResolvedValue({
      reset: true
    });

    const response = await request(app)
      .post('/api/v1/auth/password/reset')
      .send({
        token: 'b'.repeat(64),
        password: 'new-password123'
      });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Password reset successfully');
    expect(response.body.data.reset).toBe(true);
    expect(authService.resetPassword).toHaveBeenCalledWith({
      token: 'b'.repeat(64),
      password: 'new-password123'
    });
  });

  it('rejects short password reset token before calling service', async () => {
    const response = await request(app).post('/api/v1/auth/password/reset').send({
      token: 'short',
      password: 'new-password123'
    });

    expect(response.status).toBe(400);
    expect(authService.resetPassword).not.toHaveBeenCalled();
  });
});
