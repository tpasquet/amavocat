import { isIP } from 'node:net';
import type { FastifyRequest } from 'fastify';

// Alwaysdata's HTTP proxy runs on the same machine and connects over loopback
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * IP of the visitor, used as the rate-limit key.
 *
 * Alwaysdata's proxy reaches the API over loopback and passes the visitor's address in X-Real-IP;
 * it sends no X-Forwarded-For, so any X-Forwarded-For comes from the client and is ignored.
 * X-Real-IP is only trusted on loopback connections, where nothing but the proxy can connect.
 */
export function clientIp(request: Pick<FastifyRequest, 'headers' | 'socket'>): string {
  const socketIp = request.socket.remoteAddress ?? 'unknown';
  if (!LOOPBACK.has(socketIp)) {
    return socketIp;
  }
  const realIp = request.headers['x-real-ip'];
  const value = typeof realIp === 'string' ? realIp.trim() : '';
  return isIP(value) ? value : socketIp;
}
