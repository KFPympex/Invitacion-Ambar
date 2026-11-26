/**
 * Búsqueda de canciones en el catálogo público de Deezer (gratis, sin claves).
 * Solo se usan metadatos (título, artista, portada); nunca se reproduce audio.
 *
 * - Memoria temporal: la misma búsqueda no vuelve a consultar Deezer durante 1 h.
 * - Límite de salida: Deezer permite ~50 peticiones cada 5 s por IP; aquí se usan
 *   como máximo 40 para no exceder el límite cuando muchos invitados buscan desde
 *   el mismo servidor.
 */
const API = 'https://api.deezer.com';
const COVER_RE = /^https:\/\/(cdn-images|e-cdns-images)\.dzcdn\.net\/images\/cover\/[a-f0-9]+\/\d+x\d+-[\w-]+\.jpg$/;
const CACHE_TTL = 60 * 60 * 1000;
const CACHE_MAX = 500;

export class DeezerUnavailable extends Error {}

export function createDeezer({ fetchImpl = globalThis.fetch, timeoutMs = 4000 } = {}) {
  const cache = new Map();
  let windowStart = 0;
  let windowCount = 0;

  function fromCache(key) {
    const hit = cache.get(key);
    if (!hit) return undefined;
    if (hit.expires < Date.now()) {
      cache.delete(key);
      return undefined;
    }
    cache.delete(key); // reordenar (LRU)
    cache.set(key, hit);
    return hit.value;
  }
  function toCache(key, value) {
    cache.set(key, { value, expires: Date.now() + CACHE_TTL });
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  }

  async function call(path) {
    const now = Date.now();
    if (now - windowStart > 5000) {
      windowStart = now;
      windowCount = 0;
    }
    if (++windowCount > 40) throw new DeezerUnavailable('Hay muchas búsquedas en este momento. Intenta en unos segundos.');
    let res;
    try {
      res = await fetchImpl(API + path, { signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'application/json' } });
    } catch {
      throw new DeezerUnavailable('La búsqueda no está disponible ahora. Puedes escribir la canción a mano.');
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) throw new DeezerUnavailable('La búsqueda no está disponible ahora. Puedes escribir la canción a mano.');
    return data;
  }

  const clean = (s, max) => String(s || '').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

  function mapTrack(t) {
    if (!t || !Number.isSafeInteger(t.id) || !t.title || !t.artist?.name) return null;
    const cover = t.album?.cover_small;
    return {
      id: t.id,
      title: clean(t.title, 120),
      artist: clean(t.artist.name, 120),
      album: clean(t.album?.title, 120),
      cover: typeof cover === 'string' && COVER_RE.test(cover) ? cover : null,
    };
  }

  return {
    async search(query) {
      const q = clean(query, 80);
      if (q.length < 2) return [];
      const key = `s:${q.toLowerCase()}`;
      const cached = fromCache(key);
      if (cached) return cached;
      const data = await call(`/search?q=${encodeURIComponent(q)}&limit=8`);
      if (data.error) {
        if (data.error.code === 4) throw new DeezerUnavailable('Hay muchas búsquedas en este momento. Intenta en unos segundos.');
        return [];
      }
      const seen = new Set();
      const results = (data.data || [])
        .map(mapTrack)
        .filter(Boolean)
        .filter((t) => {
          const k = `${t.title.toLowerCase()}|${t.artist.toLowerCase()}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      toCache(key, results);
      return results;
    },

    /** Datos oficiales de una canción por id (no se confía en lo que envía el navegador). */
    async track(id) {
      if (!Number.isSafeInteger(id) || id <= 0) return null;
      const key = `t:${id}`;
      const cached = fromCache(key);
      if (cached !== undefined) return cached;
      const data = await call(`/track/${id}`);
      const track = data.error ? null : mapTrack(data);
      toCache(key, track);
      return track;
    },
  };
}
