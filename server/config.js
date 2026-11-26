import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Carga variables desde .env (si existe) sin dependencias externas. */
export function loadEnvFile() {
  try {
    process.loadEnvFile(path.join(ROOT, '.env'));
  } catch {
    /* .env es opcional */
  }
}

/**
 * Construye la configuración del servidor a partir de variables de entorno.
 * `overrides` permite inyectar valores en pruebas.
 */
export function loadConfig(overrides = {}) {
  const env = { ...process.env, ...overrides };
  const isProd = env.NODE_ENV === 'production';

  let adminPassword = env.ADMIN_PASSWORD || '';
  if (!adminPassword) {
    if (isProd) throw new Error('ADMIN_PASSWORD es obligatorio en producción.');
    adminPassword = crypto.randomBytes(9).toString('base64url');
    console.warn(`\n[dev] ADMIN_PASSWORD no está definido. Contraseña temporal del panel: ${adminPassword}\n`);
  }
  if (isProd && adminPassword.length < 10) {
    throw new Error('ADMIN_PASSWORD debe tener al menos 10 caracteres en producción.');
  }

  const storageDriver = (env.STORAGE_DRIVER || 'local').toLowerCase();
  const cloudinary = {
    cloudName: env.CLOUDINARY_CLOUD_NAME || '',
    apiKey: env.CLOUDINARY_API_KEY || '',
    apiSecret: env.CLOUDINARY_API_SECRET || '',
    folder: env.CLOUDINARY_FOLDER || 'xv-ambar',
  };
  if (storageDriver === 'cloudinary' && (!cloudinary.cloudName || !cloudinary.apiKey || !cloudinary.apiSecret)) {
    throw new Error('STORAGE_DRIVER=cloudinary requiere CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY y CLOUDINARY_API_SECRET.');
  }

  let trustProxy = false;
  if (env.TRUST_PROXY) {
    trustProxy = /^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY === 'true' ? 1 : env.TRUST_PROXY;
  }

  const tursoUrl = (env.TURSO_DATABASE_URL || '').trim();
  if (tursoUrl && !/^(libsql|https|wss?):\/\//.test(tursoUrl)) {
    throw new Error('TURSO_DATABASE_URL debe comenzar con libsql:// (cópiala tal cual desde Turso).');
  }
  if (isProd && !tursoUrl && env.ALLOW_LOCAL_DB !== 'true') {
    throw new Error(
      'En producción configura TURSO_DATABASE_URL y TURSO_AUTH_TOKEN (la base local se borraría en Render). ' +
        'Si tu servidor tiene disco persistente, define ALLOW_LOCAL_DB=true.',
    );
  }
  if (isProd && storageDriver === 'local' && env.ALLOW_LOCAL_DB !== 'true') {
    console.warn('[aviso] STORAGE_DRIVER=local en producción: las fotos se perderán si el servidor no tiene disco persistente.');
  }

  return {
    root: ROOT,
    isProd,
    tursoUrl,
    tursoToken: (env.TURSO_AUTH_TOKEN || '').trim(),
    port: Number(env.PORT) || 4000,
    host: env.HOST || '0.0.0.0',
    adminPassword,
    publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
    dataDir: path.resolve(ROOT, env.DATA_DIR || 'data'),
    uploadDir: path.resolve(ROOT, env.UPLOAD_DIR || 'uploads'),
    storageDriver,
    cloudinary,
    trustProxy,
    secureCookies: env.SECURE_COOKIES ? env.SECURE_COOKIES === 'true' : isProd,
    // Auto-visita para que Render gratis no se duerma (solo en producción; KEEP_ALIVE=false lo apaga)
    keepAliveUrl:
      env.KEEP_ALIVE === 'false' || !isProd
        ? ''
        : (env.KEEP_ALIVE_URL || env.RENDER_EXTERNAL_URL || env.PUBLIC_URL || '').replace(/\/+$/, ''),
    now: overrides.now, // reloj inyectable (solo pruebas)
  };
}
