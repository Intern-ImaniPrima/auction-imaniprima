const http = require('node:http');
const { EventEmitter } = require('node:events');
const { Server } = require('engine.io');

describe('Engine.IO rejected upgrade boundary', () => {
  it('handles socket errors before the rejected-upgrade timeout fires', () => {
    jest.useFakeTimers();
    const server = http.createServer();
    const engine = new Server();
    const socket = new EventEmitter();
    socket.writable = true;
    socket.bytesWritten = 0;
    socket.end = jest.fn();
    try {
      engine.attach(server);
      server.emit('upgrade', { url: '/not-the-realtime-endpoint' }, socket, Buffer.alloc(0));
      expect(() =>
        socket.emit('error', Object.assign(new Error('Synthetic reset'), { code: 'ECONNRESET' }))
      ).not.toThrow();
      jest.advanceTimersByTime(1000);
      expect(socket.end).toHaveBeenCalledTimes(1);
    } finally {
      engine.close();
      jest.useRealTimers();
    }
  });
});
