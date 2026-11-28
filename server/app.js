import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { openDb } from './db.js';
import { createSettingsStore } from './settings.js';
import { createStorage } from './lib/storage.js';
import { createAuth } from './lib/auth.js';
import { createDeezer } from './lib/deezer.js';
import { createRateLimiter } from './lib/rateLimit.js';
import { HttpError } from './lib/validate.js';
import { publicRouter, MAX_UPLOAD_MB } from './routes/public.js';
import { adminRouter } from './routes/admin.js';
import { createIndexRenderer } from './lib/page.js';

function securityHeaders(cfg) {
  const imgSrc = ["'self'", 'data:', 'blob:', 'https://cdn-images.dzcdn.net', 'https://e-cdns-images.dzcdn.net'];
  if (cfg.storageDriver === 'cloudinary') imgSrc.push('https://res.cloudinary.com');
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    `img-src ${imgSrc.join(' ')}`,
    "media-src 'self' blob: https:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  return (req, res, next) => {
    res.set({
      'Content-Security-Policy': csp,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'geolocation=(), microphone=(), payment=()',
      'Cross-Origin-Opener-Policy': 'same-origin',
    });
    if (cfg.isProd) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  };
}

/** Rechaza peticiones que modifican datos desde otro origen (defensa CSRF adicional). */
function sameOriginWrites(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin) {
    let host;
    try {
      host = new URL(origin).host;
    } catch {
      host = '';
    }
    const expected = req.get('x-forwarded-host') || req.get('host');
    if (host !== expected) return res.status(403).json({ error: 'Origen no permitido.' });
  }
  next();
}

export async function createApp(cfg) {
  const db = await openDb(cfg);
  const ctx = {
    cfg,
    db,
    settings: createSettingsStore(db),
    storage: cfg.storage || createStorage(cfg),
    auth: createAuth(db, cfg),
    deezer: cfg.deezer || createDeezer(),
    now: cfg.now || (() => Date.now()),
  };
  const limit = createRateLimiter();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', cfg.trustProxy);
  app.use(securityHeaders(cfg));
  app.use(sameOriginWrites);
  // Invitación privada: que los buscadores no indexen la página ni las fotos (incluye fotos de una menor)
  app.use((req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow, noimageindex');
    next();
  });
  app.use('/api', express.json({ limit: '64kb' }));

  app.use('/api', publicRouter(ctx, limit));
  app.use('/api/admin', adminRouter(ctx, limit));
  app.use('/api', (req, res) => res.status(404).json({ error: 'No encontrado.' }));

  // Revisión de salud: también consulta la base de datos para mantenerla activa
  app.get('/healthz', async (req, res) => {
    try {
      await db.get('SELECT 1 AS ok');
      res.set('Cache-Control', 'no-store').json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  app.use(
    '/media',
    express.static(cfg.uploadDir, {
      index: false,
      dotfiles: 'deny',
      immutable: true,
      maxAge: '30d',
      fallthrough: false,
    }),
  );

  // Página principal con metadatos de vista previa (WhatsApp, Facebook…)
  app.get(['/', '/index.html', '/index'], createIndexRenderer(ctx));

  // express.static redirige /admin → /admin/ automáticamente
  app.use(
    express.static(path.join(cfg.root, 'public'), {
      extensions: ['html'],
      maxAge: cfg.isProd ? '1h' : 0,
      setHeaders(res, file) {
        if (file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
        if (file.includes(`${path.sep}admin${path.sep}`)) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      },
    }),
  );

  app.use((req, res) => res.status(404).sendFile(path.join(cfg.root, 'public', '404.html')));

  // Manejo central de errores
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message, ...err.extra });
    }
    if (err instanceof multer.MulterError) {
      const msg =
        err.code === 'LIMIT_FILE_SIZE'
          ? `La fotografía supera el límite de ${MAX_UPLOAD_MB} MB.`
          : 'No se pudo procesar el archivo enviado.';
      return res.status(400).json({ error: msg });
    }
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'La información enviada es demasiado grande.' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Formato de datos inválido.' });
    if (err.status === 404 || err.statusCode === 404) return res.status(404).end();
    console.error(err);
    res.status(500).json({ error: 'Ocurrió un error inesperado. Intenta de nuevo.' });
  });

  return { app, db, ctx, close: () => db.close() };
}
