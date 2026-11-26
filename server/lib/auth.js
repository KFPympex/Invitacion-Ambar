import crypto from 'node:crypto';

const COOKIE = 'xv_admin';
const TTL_MS = 7 * 24 * 3600 * 1000;

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest();
export const sha256hex = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

/** Sesiones de administrador guardadas (con hash) en la base de datos, cookie httpOnly + SameSite=Strict. */
export function createAuth(db, cfg) {
  const passwordHash = sha256(cfg.adminPassword);
  const cookieOpts = {
    httpOnly: true,
    sameSite: 'strict',
    secure: cfg.secureCookies,
    path: '/',
  };

  async function isAdmin(req) {
    if (req._isAdmin !== undefined) return req._isAdmin;
    const token = readCookie(req, COOKIE);
    let ok = false;
    if (token && token.length <= 100) {
      const row = await db.get('SELECT expires_at FROM sessions WHERE token_hash = ?', [sha256hex(token)]);
      ok = !!row && row.expires_at > Date.now();
    }
    req._isAdmin = ok;
    return ok;
  }

  return {
    isAdmin,
    checkPassword(password) {
      if (typeof password !== 'string' || !password || password.length > 256) return false;
      return crypto.timingSafeEqual(sha256(password), passwordHash);
    },
    async login(res) {
      await db.run('DELETE FROM sessions WHERE expires_at < ?', [Date.now()]);
      const token = crypto.randomBytes(32).toString('base64url');
      await db.run('INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)', [sha256hex(token), Date.now() + TTL_MS]);
      res.cookie(COOKIE, token, { ...cookieOpts, maxAge: TTL_MS });
    },
    async logout(req, res) {
      const token = readCookie(req, COOKIE);
      if (token) await db.run('DELETE FROM sessions WHERE token_hash = ?', [sha256hex(token)]);
      res.clearCookie(COOKIE, cookieOpts);
    },
    async require(req, res, next) {
      if (!(await isAdmin(req))) return res.status(401).json({ error: 'Sesión no válida. Inicia sesión de nuevo.' });
      next();
    },
  };
}
