import { describe, expect, it } from 'vitest';
import { clientIp } from '../src/client-ip.js';

const request = (remoteAddress: string | undefined, headers: Record<string, string> = {}) =>
  ({ socket: { remoteAddress }, headers }) as unknown as Parameters<typeof clientIp>[0];

describe('clientIp', () => {
  it('uses X-Real-IP from the local proxy', () => {
    expect(clientIp(request('::1', { 'x-real-ip': '203.0.113.5' }))).toBe('203.0.113.5');
    expect(clientIp(request('127.0.0.1', { 'x-real-ip': '2001:db8::1' }))).toBe('2001:db8::1');
    expect(clientIp(request('::ffff:127.0.0.1', { 'x-real-ip': ' 203.0.113.5 ' }))).toBe('203.0.113.5');
  });

  it('ignores X-Real-IP from a non-local peer', () => {
    expect(clientIp(request('198.51.100.7', { 'x-real-ip': '203.0.113.5' }))).toBe('198.51.100.7');
  });

  it('never uses X-Forwarded-For', () => {
    expect(clientIp(request('::1', { 'x-forwarded-for': '203.0.113.5' }))).toBe('::1');
  });

  it('falls back to the socket address when X-Real-IP is not a single IP', () => {
    expect(clientIp(request('::1', { 'x-real-ip': '203.0.113.5, 198.51.100.7' }))).toBe('::1');
    expect(clientIp(request('::1', { 'x-real-ip': 'garbage' }))).toBe('::1');
    expect(clientIp(request(undefined))).toBe('unknown');
  });
});
