const request = require('supertest');

jest.mock('../auth.service', () => ({
  login: jest.fn(),
  logout: jest.fn(),
  refresh: jest.fn(),
  register: jest.fn()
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
      password: 'password123'
    });

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.message).toBe('User registered successfully');
    expect(response.body.data.tokens.accessToken).toBe('access-token');
    expect(authService.register).toHaveBeenCalledWith({
      name: 'Test User',
      email: 'test@example.com',
      password: 'password123',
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
    expect(response.body.message).toBe('Validation failed');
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
});
