const net = require('node:net');
const { createUploadScanner } = require('../upload-scanner');

describe('ClamD upload scanning adapter', () => {
  let server;
  let sockets;
  let config;
  let databaseDate;
  beforeEach(async () => {
    databaseDate = new Date().toUTCString();
    sockets = new Set();
    server = net.createServer((socket) => {
      sockets.add(socket);
      socket.on('error', () => {});
      socket.on('close', () => sockets.delete(socket));
      socket.on('data', (bytes) => {
        if (bytes.toString() === 'zVERSION\0') socket.end(`ClamAV 1.5.4/28145/${databaseDate}\0`);
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    config = {
      nodeEnv: 'production',
      deploymentProfile: 'public',
      uploadScanProvider: 'clamav',
      uploadScanHost: '127.0.0.1',
      uploadScanPort: server.address().port,
      uploadScanTimeoutMs: 100,
      uploadScanMaxConcurrent: 1,
      uploadScanMaxSizeBytes: 1024
    };
  });
  afterEach(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  function replyAfterStream(reply) {
    server.on('connection', (socket) => {
      let bytes = Buffer.alloc(0);
      socket.on('data', (chunk) => {
        if (chunk.toString() === 'zVERSION\0') return;
        bytes = Buffer.concat([bytes, chunk]);
        if (bytes.length >= 19) {
          expect(bytes.subarray(0, 10).toString()).toBe('zINSTREAM\0');
          expect(bytes.readUInt32BE(10)).toBe(1);
          expect(bytes[14]).toBe(97);
          expect(bytes.readUInt32BE(15)).toBe(0);
          socket.end(reply);
        }
      });
    });
  }
  it('frames INSTREAM and accepts only a complete clean verdict', async () => {
    replyAfterStream('stream: OK\0');
    await expect(createUploadScanner(config).scan(Buffer.from('a'))).resolves.toEqual({ status: 'clean' });
  });
  it('handles fragmented scanner replies', async () => {
    server.on('connection', (socket) =>
      socket.on('data', (bytes) => {
        if (bytes.toString() === 'zVERSION\0') return;
        socket.write('stream: ');
        setTimeout(() => socket.end('OK\0'), 10);
        socket.removeAllListeners('data');
      })
    );
    await expect(createUploadScanner(config).scan(Buffer.from('a'))).resolves.toEqual({ status: 'clean' });
  });
  it('rejects detections without reflecting signature or filename to the user', async () => {
    replyAfterStream('stream: Eicar-Test-Signature FOUND\0');
    await expect(createUploadScanner(config).scan(Buffer.from('a'))).rejects.toMatchObject({
      statusCode: 400,
      message: 'Uploaded file did not pass security scanning'
    });
  });
  it.each(['stream: scan failed ERROR\0', 'OK\0', 'stream: OK', 'stream: OK\0unexpected', 'x'.repeat(4097)])(
    'fails closed for invalid or incomplete verdicts',
    async (reply) => {
      replyAfterStream(reply);
      await expect(createUploadScanner(config).scan(Buffer.from('a'))).rejects.toMatchObject({
        statusCode: 503
      });
    }
  );
  it('bounds file size and simultaneous scans', async () => {
    const scanner = createUploadScanner(config);
    await expect(scanner.scan(Buffer.alloc(1025))).rejects.toMatchObject({ statusCode: 413 });
    const pending = scanner.scan(Buffer.from('a'));
    const result = expect(pending).rejects.toMatchObject({ statusCode: 503 });
    await expect(scanner.scan(Buffer.from('a'))).rejects.toMatchObject({ statusCode: 503 });
    await result;
    const retry = scanner.scan(Buffer.from('a'));
    await expect(retry).rejects.toMatchObject({ statusCode: 503 });
  });
  it('does not permit disabling scanning for public production', async () => {
    const scanner = createUploadScanner({ ...config, uploadScanProvider: 'disabled' });
    await expect(scanner.scan(Buffer.from('a'))).rejects.toMatchObject({ statusCode: 503 });
    expect((await scanner.checkHealth()).status).toBe('error');
  });
  it('marks development bypass explicitly, never as clean', async () => {
    const scanner = createUploadScanner({ ...config, nodeEnv: 'test', uploadScanProvider: 'disabled' });
    await expect(scanner.scan(Buffer.from('a'))).resolves.toEqual({ status: 'disabled' });
    expect((await scanner.checkHealth()).status).toBe('disabled');
  });
  it('requires the exact PONG response for scanner readiness', async () => {
    server.on('connection', (socket) =>
      socket.on('data', (bytes) => {
        if (bytes.toString() === 'zVERSION\0') return;
        expect(bytes.toString()).toBe('zPING\0');
        socket.end('PONG\0');
      })
    );
    expect((await createUploadScanner(config).checkHealth()).status).toBe('ok');
  });
  it('reports readiness failure on network errors', async () => {
    server.on('connection', (socket) => socket.destroy());
    expect((await createUploadScanner(config).checkHealth()).status).toBe('error');
  });
  it.each([
    new Date(Date.now() - 8 * 86400000).toUTCString(),
    new Date(Date.now() + 2 * 86400000).toUTCString(),
    'invalid date'
  ])('rejects scans and readiness with stale or invalid signature timestamps', async (date) => {
    databaseDate = date;
    server.on('connection', (socket) =>
      socket.on('data', (bytes) => {
        if (bytes.toString() === 'zPING\0') socket.end('PONG\0');
      })
    );
    const scanner = createUploadScanner(config);
    await expect(scanner.scan(Buffer.from('a'))).rejects.toMatchObject({ statusCode: 503 });
    expect((await scanner.checkHealth()).status).toBe('error');
  });
});
