/** Limitador de peticiones en memoria (ventana fija). Suficiente para una sola instancia. */
export function createRateLimiter() {
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, 60_000);
  timer.unref();

  return function limit(name, max, windowMs, keyFn = (req) => req.ip) {
    return (req, res, next) => {
      const key = `${name}:${keyFn(req)}`;
      const now = Date.now();
      let entry = hits.get(key);
      if (!entry || entry.reset <= now) {
        entry = { count: 0, reset: now + windowMs };
        hits.set(key, entry);
      }
      entry.count += 1;
      if (entry.count > max) {
        res.set('Retry-After', String(Math.ceil((entry.reset - now) / 1000)));
        return res.status(429).json({ error: 'Demasiados intentos. Intenta de nuevo en unos minutos.' });
      }
      next();
    };
  };
}
