import { expect, it } from 'vitest';
import { setupApp } from './helpers.js';

it('reports health', async () => {
  const ctx = await setupApp();
  const res = await ctx.app.inject({ method: 'GET', url: '/api/health' });
  expect(res.json()).toEqual({ status: 'ok' });
  await ctx.teardown();
});

it('describes the proxy chain of the caller', async () => {
  const ctx = await setupApp();
  const res = await ctx.app.inject({
    method: 'GET',
    url: '/api/health/client',
    remoteAddress: '10.0.0.1',
    headers: { 'x-forwarded-for': '203.0.113.9, 198.51.100.7', 'x-real-ip': '198.51.100.7' },
  });
  expect(res.headers['cache-control']).toBe('no-store');
  expect(res.json()).toMatchObject({
    remoteAddress: '10.0.0.1',
    forwardedFor: ['203.0.113.9', '198.51.100.7'],
    forwardedHeaders: ['x-forwarded-for', 'x-real-ip'],
    realIp: '198.51.100.7',
    // X-Real-IP is only trusted from a loopback proxy
    rateLimitKey: '10.0.0.1',
  });
  await ctx.teardown();
});
