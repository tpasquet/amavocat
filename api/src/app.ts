import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import type { Config } from './config.js';
import type { Db } from './db/client.js';
import { authPlugin } from './auth/plugin.js';
import { contentRoutes, type EntriesChangedEvent } from './content/routes.js';
import { ContentTypeRegistry } from './content/registry.js';
import { contentTypes } from './content/types/index.js';
import { mediaRoutes } from './media/routes.js';
import { adminRoutes } from './admin/routes.js';
import { contactRoutes } from './contact/routes.js';
import { smtpMailer, type Mailer } from './contact/mailer.js';
import { clientIp } from './client-ip.js';

export async function buildApp(opts: {
  config: Config;
  db: Db;
  registry?: ContentTypeRegistry;
  onEntriesChanged?: (event: EntriesChangedEvent) => void;
  /** Overrides the SMTP mailer built from the config (tests) */
  mailer?: Mailer;
}) {
  const { config, db } = opts;

  const app = Fastify({
    logger: config.env === 'test' ? false : { level: config.env === 'production' ? 'info' : 'debug' },
    // Alwaysdata's proxy sends X-Real-IP, not X-Forwarded-For: the client IP is resolved by clientIp().
    // trustProxy: true would trust client-supplied X-Forwarded-For entries and let them bypass the rate limits.
    trustProxy: false,
  });

  await app.register(cookie);
  await app.register(cors, { origin: config.corsOrigins, credentials: true });
  // Opt-in per route (login, contact form); other routes are not rate limited for now
  await app.register(rateLimit, { global: false, keyGenerator: clientIp });

  // Cookies are SameSite=Strict; also refuse state-changing requests coming from unknown origins
  app.addHook('onRequest', async (request, reply) => {
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') {
      return;
    }
    const origin = request.headers.origin;
    if (origin && !config.corsOrigins.includes(origin) && !isSameOrigin(origin, request.host)) {
      await reply.code(403).send({ error: 'forbidden_origin' });
    }
  });

  await app.register(authPlugin, { db, config });
  await app.register(contentRoutes, {
    db,
    registry: opts.registry ?? new ContentTypeRegistry(contentTypes),
    onEntriesChanged: opts.onEntriesChanged,
  });
  await app.register(mediaRoutes, { config });
  await app.register(adminRoutes, { config });
  await app.register(contactRoutes, {
    mailer: opts.mailer ?? (config.contact ? smtpMailer(config.contact.smtp) : undefined),
    settings: config.contact,
  });

  app.get('/api/health', async () => ({ status: 'ok' }));

  // TEMPORARY diagnostic: shows the proxy headers seen by the API and the resulting rate-limit key,
  // to check in production that a client cannot spoof X-Real-IP. Remove once checked.
  app.get('/api/health/client', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const forwardedFor = request.headers['x-forwarded-for'];
    return {
      remoteAddress: request.socket.remoteAddress ?? null,
      forwardedFor: (Array.isArray(forwardedFor) ? forwardedFor.join(',') : (forwardedFor ?? ''))
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean),
      forwardedHeaders: Object.keys(request.headers).filter((name) => /forwarded|real-ip|client-ip/i.test(name)),
      realIp: request.headers['x-real-ip'] ?? null,
      rateLimitKey: clientIp(request),
    };
  });

  return app;
}

// The admin app is served by the API itself, so its requests carry the API's own origin
function isSameOrigin(origin: string, host: string): boolean {
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
