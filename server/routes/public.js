import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import { EVENT, VENUES, deriveTimes, timelineWithInstants, rsvpDeadlineMs, songsStatus, publicSections } from '../settings.js';
import { DeezerUnavailable } from '../lib/deezer.js';
import { computeState, simulatedNow } from '../../public/js/state.js';
import { TZ } from '../lib/time.js';
import { HttpError, requireText, normalizeKey } from '../lib/validate.js';
import { sha256hex, safeEqualHex } from '../lib/auth.js';
import { detectImage, imageSize, stripJpegMetadata } from '../lib/images.js';

export const MAX_UPLOAD_MB = 10;
const OWNER_RE = /^[a-f0-9]{32,128}$/;
const isUniqueError = (err) => /UNIQUE/i.test(String(err?.message || err?.cause?.message || ''));

export function baseUrl(ctx, req) {
  return ctx.cfg.publicUrl || `${req.protocol}://${req.get('host')}`;
}

/** Momento actual (real o simulado por un administrador para vista previa). */
export async function resolveNow(ctx, req, times) {
  const sim = typeof req.query.sim === 'string' ? req.query.sim : '';
  if (sim && (await ctx.auth.isAdmin(req))) {
    const t = simulatedNow(times, sim);
    if (t !== null) return { now: t, simulated: sim };
  }
  return { now: ctx.now(), simulated: null };
}

const SQL = {
  guestByCode: 'SELECT id, code, name, seats FROM guests WHERE code = ?',
  rsvpByGuest: 'SELECT * FROM rsvps WHERE guest_id = ?',
  rsvpByName: 'SELECT * FROM rsvps WHERE name_key = ?',
  rsvpByToken: 'SELECT * FROM rsvps WHERE edit_token_hash = ?',
  rsvpInsert:
    'INSERT INTO rsvps (guest_id, name, name_key, attending, companions, comment, edit_token_hash) VALUES (?, ?, ?, ?, ?, ?, ?)',
  rsvpUpdate: `UPDATE rsvps SET guest_id = ?, name = ?, name_key = ?, attending = ?, companions = ?, comment = ?, edit_token_hash = ?,
     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
  songByKey: 'SELECT id FROM songs WHERE song_key = ?',
  songByDeezer: 'SELECT id FROM songs WHERE deezer_id = ?',
  songVote: "UPDATE songs SET votes = votes + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?",
  songInsert: 'INSERT INTO songs (title, artist, song_key, guest_name, deezer_id, cover_url) VALUES (?, ?, ?, ?, ?, ?)',
  songsTop: 'SELECT title, artist, votes, cover_url FROM songs ORDER BY votes DESC, id DESC LIMIT 8',
  photosApproved: `SELECT id, url, thumb_url, width, height, uploader_name, created_at FROM photos
     WHERE status = 'approved' AND id < ? ORDER BY id DESC LIMIT ?`,
  photosApprovedCount: "SELECT COUNT(*) AS n FROM photos WHERE status = 'approved'",
  photosMine: `SELECT id, url, thumb_url, width, height, uploader_name, status, created_at FROM photos
     WHERE owner_hash = ? ORDER BY id DESC LIMIT 200`,
  photoBySha: 'SELECT id FROM photos WHERE sha256 = ?',
  photoById: 'SELECT * FROM photos WHERE id = ?',
  photoInsert: `INSERT INTO photos (public_id, url, thumb_url, storage_ref, width, height, bytes, sha256, uploader_name, owner_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  photoDelete: 'DELETE FROM photos WHERE id = ?',
};

export function publicRouter(ctx, limit) {
  const { db, settings, storage } = ctx;
  const r = express.Router();

  async function context(req) {
    const s = await settings.all();
    const times = deriveTimes(s);
    const { now, simulated } = await resolveNow(ctx, req, times);
    const state = computeState(times, now);
    const deadline = rsvpDeadlineMs(s);
    const rsvpOpen =
      s.rsvpEnabled && state.phase !== 'live' && state.phase !== 'after' && (!deadline || now <= deadline);
    const uploadsOpen = s.uploadsEnabled && state.galleryUnlocked;
    const songs = songsStatus(s, state);
    return { s, times, now, simulated, state, rsvpOpen, uploadsOpen, songs, songsOpen: songs.open };
  }

  const ownerHash = (req) => {
    const t = req.get('x-owner-token');
    return t && OWNER_RE.test(t) ? sha256hex(t) : null;
  };

  // ───────────────────────── Configuración pública ─────────────────────────
  r.get('/config', async (req, res) => {
    const c = await context(req);
    let guest = null;
    const code = typeof req.query.i === 'string' ? req.query.i.trim().toUpperCase() : '';
    if (code && /^[A-Z0-9]{4,16}$/.test(code)) {
      const g = await db.get(SQL.guestByCode, [code]);
      if (g) {
        const existing = await db.get(SQL.rsvpByGuest, [g.id]);
        guest = {
          code: g.code,
          name: g.name,
          seats: g.seats,
          maxCompanions: Math.max(0, g.seats - 1),
          rsvp: existing ? { attending: !!existing.attending, companions: existing.companions } : null,
        };
      }
    }
    res.set('Cache-Control', 'no-store');
    res.json({
      serverNow: c.now,
      simulated: c.simulated,
      timezone: TZ,
      event: { ...EVENT, eventDate: c.s.eventDate, startTime: c.s.startTime, ...c.times },
      venues: VENUES,
      timeline: timelineWithInstants(c.s),
      faq: c.s.faq,
      sections: publicSections(c.s),
      memories: c.s.memoriesEnabled !== false,
      texts: {
        welcomePhrase: c.s.welcomePhrase,
        invitationMessage: c.s.invitationMessage,
        thanksMessage: c.s.thanksMessage,
      },
      rsvp: {
        open: c.rsvpOpen,
        enabled: c.s.rsvpEnabled,
        deadline: c.s.rsvpDeadline,
        maxCompanions: c.s.maxCompanionsDefault,
      },
      songs: { open: c.songs.open, reason: c.songs.reason, mode: c.s.songsMode, search: true },
      gallery: { unlocked: c.state.galleryUnlocked, uploadsOpen: c.uploadsOpen, maxUploadMb: MAX_UPLOAD_MB },
      musicUrl: c.s.musicUrl,
      guest,
      state: c.state,
    });
  });

  // ───────────────────────── Confirmación de asistencia ─────────────────────────
  r.post('/rsvp', limit('rsvp', 20, 15 * 60e3), async (req, res) => {
    const body = req.body || {};
    if (body.website) return res.json({ ok: true }); // trampa anti-bots
    const c = await context(req);
    if (!c.rsvpOpen) throw new HttpError(403, 'El periodo de confirmación ha concluido.');

    const name = requireText(body, 'name', 'Tu nombre', { min: 2, max: 80 });
    const nameKey = normalizeKey(name);
    if (nameKey.length < 2) throw new HttpError(400, 'Escribe un nombre válido.', { field: 'name' });
    if (typeof body.attending !== 'boolean') {
      throw new HttpError(400, 'Indica si podrás asistir.', { field: 'attending' });
    }
    const attending = body.attending;
    const comment = requireText(body, 'comment', 'Comentario', { max: 500, multiline: true, optional: true });

    let guest = null;
    if (body.inviteCode) {
      const code = String(body.inviteCode).trim().toUpperCase();
      guest = /^[A-Z0-9]{4,16}$/.test(code) ? await db.get(SQL.guestByCode, [code]) : null;
      if (!guest) throw new HttpError(400, 'El enlace de invitación no es válido.');
    }
    const maxCompanions = guest ? Math.max(0, guest.seats - 1) : c.s.maxCompanionsDefault;
    const companions = attending ? body.companions ?? 0 : 0;
    if (!Number.isInteger(companions) || companions < 0 || companions > maxCompanions) {
      throw new HttpError(400, `Puedes registrar hasta ${maxCompanions} acompañante(s).`, { field: 'companions' });
    }

    const editToken = typeof body.editToken === 'string' && body.editToken.length <= 100 ? body.editToken : '';
    const tokenHash = editToken ? sha256hex(editToken) : '';
    const owns = (row) => !!tokenHash && safeEqualHex(tokenHash, row.edit_token_hash);

    let result;
    try {
      result = await db.transaction(async (t) => {
        let existing = guest ? await t.get(SQL.rsvpByGuest, [guest.id]) : null;
        if (!existing && tokenHash) existing = (await t.get(SQL.rsvpByToken, [tokenHash])) || null;
        const sameName = await t.get(SQL.rsvpByName, [nameKey]);

        if (sameName && (!existing || sameName.id !== existing.id)) {
          if (!existing && ((guest && sameName.guest_id === null) || owns(sameName))) {
            existing = sameName; // misma persona: se actualiza su registro
          } else {
            throw new HttpError(
              409,
              'Ya existe una confirmación con este nombre. Si necesitas cambiarla, hazlo desde el mismo dispositivo o comunícate con la familia.',
              { code: 'duplicate', field: 'name' },
            );
          }
        }

        const newToken = crypto.randomBytes(24).toString('base64url');
        const newHash = sha256hex(newToken);
        const guestId = guest ? guest.id : existing ? existing.guest_id : null;
        const values = [guestId, name, nameKey, attending ? 1 : 0, companions, comment || null, newHash];
        if (existing) await t.run(SQL.rsvpUpdate, [...values, existing.id]);
        else await t.run(SQL.rsvpInsert, values);
        return { updated: !!existing, token: newToken };
      });
    } catch (err) {
      if (isUniqueError(err)) {
        throw new HttpError(409, 'Ya existe una confirmación con este nombre.', { code: 'duplicate', field: 'name' });
      }
      throw err;
    }

    res.status(result.updated ? 200 : 201).json({
      ok: true,
      updated: result.updated,
      editToken: result.token,
      rsvp: { name, attending, companions, comment },
    });
  });

  // ───────────────────────── Sugerencias musicales ─────────────────────────
  r.get('/songs', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ songs: await db.all(SQL.songsTop) });
  });

  // Búsqueda en Deezer (pasa por el servidor: Deezer no permite llamadas directas desde el navegador)
  r.get('/songs/search', limit('songs-search', 90, 60e3), async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.set('Cache-Control', 'private, max-age=300');
    try {
      res.json({ results: await ctx.deezer.search(q) });
    } catch (err) {
      if (err instanceof DeezerUnavailable) throw new HttpError(503, err.message);
      throw err;
    }
  });

  r.post('/songs', limit('songs', 40, 15 * 60e3), async (req, res) => {
    const body = req.body || {};
    if (body.website) return res.json({ ok: true });
    const c = await context(req);
    if (!c.songsOpen) {
      const msg = c.songs.reason === 'notYet'
        ? 'Las sugerencias musicales se abrirán el día de la fiesta.'
        : 'Las sugerencias musicales están cerradas.';
      throw new HttpError(403, msg);
    }
    const guestName = requireText(body, 'guestName', 'Tu nombre', { max: 60, optional: true });

    // Si eligió una canción del buscador, se usan los datos oficiales de Deezer (no los del navegador)
    let title, artist, deezerId = null, cover = null;
    if (body.deezerId !== undefined && body.deezerId !== null) {
      if (!Number.isSafeInteger(body.deezerId) || body.deezerId <= 0) throw new HttpError(400, 'Canción inválida.');
      const track = await ctx.deezer.track(body.deezerId).catch(() => null);
      if (track) {
        ({ title, artist, cover } = track);
        deezerId = track.id;
      }
    }
    if (!title) {
      title = requireText(body, 'title', 'Nombre de la canción', { min: 1, max: 120 });
      artist = requireText(body, 'artist', 'Artista', { min: 1, max: 120 });
    }
    const key = `${normalizeKey(title)}|${normalizeKey(artist)}`;
    if (key.length < 3) throw new HttpError(400, 'Escribe una canción y artista válidos.');

    const existing = (deezerId && (await db.get(SQL.songByDeezer, [deezerId]))) || (await db.get(SQL.songByKey, [key]));
    if (existing) {
      await db.run(SQL.songVote, [existing.id]);
      return res.json({ ok: true, duplicate: true, song: { title, artist } });
    }
    try {
      await db.run(SQL.songInsert, [title, artist, key, guestName || null, deezerId, cover]);
    } catch (err) {
      if (!isUniqueError(err)) throw err;
      return res.json({ ok: true, duplicate: true, song: { title, artist } }); // llegó al mismo tiempo que otra igual
    }
    res.status(201).json({ ok: true, duplicate: false, song: { title, artist } });
  });

  // ───────────────────────── Galería de fotografías ─────────────────────────
  r.get('/photos', async (req, res) => {
    const before = Number.parseInt(req.query.before, 10);
    const pageSize = 24;
    const rows = await db.all(SQL.photosApproved, [Number.isFinite(before) ? before : Number.MAX_SAFE_INTEGER, pageSize + 1]);
    const hasMore = rows.length > pageSize;
    const photos = rows.slice(0, pageSize);
    const owner = ownerHash(req);
    const mine = owner && !Number.isFinite(before) ? await db.all(SQL.photosMine, [owner]) : [];
    const total = (await db.get(SQL.photosApprovedCount)).n;
    res.set('Cache-Control', 'no-store');
    res.json({ photos, mine, total, nextCursor: hasMore ? photos[photos.length - 1].id : null });
  });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 2, fields: 6, fieldSize: 2048, parts: 8 },
    fileFilter: (req, file, cb) => {
      if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) cb(null, true);
      else cb(new HttpError(400, 'Formato no permitido. Usa fotografías JPG, PNG o WebP.'));
    },
  });

  const uploadGate = async (req, res, next) => {
    const owner = ownerHash(req);
    if (!owner) throw new HttpError(400, 'Falta el identificador del dispositivo.');
    const c = await context(req);
    const allowed = c.s.uploadsEnabled && (c.state.galleryUnlocked || (await ctx.auth.isAdmin(req)));
    if (!allowed) throw new HttpError(403, 'La galería todavía no está abierta para recibir fotografías.');
    req.ownerHash = owner;
    next();
  };

  r.post(
    '/photos',
    limit('photos-ip', 600, 60 * 60e3),
    limit('photos', 80, 60 * 60e3, (req) => `${req.ip}:${req.get('x-owner-token') || ''}`),
    uploadGate,
    upload.fields([
      { name: 'image', maxCount: 1 },
      { name: 'thumb', maxCount: 1 },
    ]),
    async (req, res) => {
      const image = req.files?.image?.[0];
      const thumb = req.files?.thumb?.[0] || image;
      if (!image) throw new HttpError(400, 'No se recibió ninguna fotografía.');
      if (req.body?.consent !== 'true') {
        throw new HttpError(400, 'Necesitamos tu autorización para publicar la fotografía.');
      }
      const uploader = requireText(req.body, 'name', 'Tu nombre', { max: 60, optional: true });

      const type = detectImage(image.buffer);
      const thumbType = detectImage(thumb.buffer);
      if (!type || !thumbType) throw new HttpError(400, 'El archivo no es una imagen válida.');
      const size = imageSize(image.buffer, type.ext);
      if (!size || size.width < 16 || size.height < 16 || size.width > 12000 || size.height > 12000) {
        throw new HttpError(400, 'No pudimos leer las dimensiones de la imagen.');
      }

      const sha = crypto.createHash('sha256').update(image.buffer).digest('hex');
      if (await db.get(SQL.photoBySha, [sha])) {
        throw new HttpError(409, 'Esta fotografía ya fue compartida.', { code: 'duplicate' });
      }

      const imgBuf = type.ext === 'jpg' ? stripJpegMetadata(image.buffer) : image.buffer;
      const thumbBuf = thumbType.ext === 'jpg' ? stripJpegMetadata(thumb.buffer) : thumb.buffer;
      const publicId = crypto.randomBytes(16).toString('hex');

      const full = await storage.save(imgBuf, publicId, type);
      let small;
      try {
        small = thumb === image ? full : await storage.save(thumbBuf, `${publicId}_t`, thumbType);
      } catch (err) {
        await storage.remove(full.ref).catch(() => {});
        throw err;
      }

      let info;
      try {
        info = await db.run(SQL.photoInsert, [
          publicId,
          full.url,
          small.url,
          JSON.stringify({ image: full.ref, thumb: small.ref }),
          size.width,
          size.height,
          imgBuf.length,
          sha,
          uploader || null,
          req.ownerHash,
        ]);
      } catch (err) {
        await storage.remove(full.ref).catch(() => {});
        if (small !== full) await storage.remove(small.ref).catch(() => {});
        if (isUniqueError(err)) throw new HttpError(409, 'Esta fotografía ya fue compartida.');
        throw err;
      }

      res.status(201).json({
        ok: true,
        photo: {
          id: info.lastInsertRowid,
          url: full.url,
          thumb_url: small.url,
          width: size.width,
          height: size.height,
          uploader_name: uploader || null,
          status: 'pending',
        },
      });
    },
  );

  r.delete('/photos/:id', limit('photos-del', 60, 15 * 60e3), async (req, res) => {
    const owner = ownerHash(req);
    const photo = await db.get(SQL.photoById, [Number(req.params.id) || 0]);
    if (!photo || !owner || !safeEqualHex(owner, photo.owner_hash)) {
      throw new HttpError(404, 'Fotografía no encontrada.');
    }
    await removePhotoFiles(storage, photo);
    await db.run(SQL.photoDelete, [photo.id]);
    res.json({ ok: true });
  });

  // ───────────────────────── Calendario y QR ─────────────────────────
  r.get('/calendar.ics', async (req, res) => {
    const times = deriveTimes(await settings.all());
    if (!times.eventStart) throw new HttpError(404, 'La fecha del evento aún no está definida.');
    res.set('Content-Type', 'text/calendar; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="xv-ambar-munoz-lira.ics"');
    res.send(buildIcs(times, baseUrl(ctx, req)));
  });

  r.get('/qr.svg', async (req, res) => {
    // ?s=galeria: tarjetas de las mesas, lleva directo a subir fotografías
    const anchor = req.query.s === 'galeria' ? '#galeria' : '';
    const svg = await QRCode.toString(`${baseUrl(ctx, req)}/${anchor}`, {
      type: 'svg',
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#0b2a3a', light: '#ffffff' },
    });
    res.set('Content-Type', 'image/svg+xml');
    res.set('Cache-Control', 'public, max-age=3600');
    if (req.query.download) res.set('Content-Disposition', 'attachment; filename="qr-xv-ambar.svg"');
    res.send(svg);
  });

  return r;
}

export async function removePhotoFiles(storage, photo) {
  let refs = {};
  try {
    refs = JSON.parse(photo.storage_ref);
  } catch {
    /* sin referencias */
  }
  await storage.remove(refs.image).catch((e) => console.error('No se pudo borrar imagen:', e.message));
  if (refs.thumb && JSON.stringify(refs.thumb) !== JSON.stringify(refs.image)) {
    await storage.remove(refs.thumb).catch((e) => console.error('No se pudo borrar miniatura:', e.message));
  }
}

// ─── iCalendar (RFC 5545) ───
const icsDate = (isoStr) => isoStr.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsText = (s) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
function fold(line) {
  if (Buffer.byteLength(line, 'utf8') <= 75) return line;
  const parts = [];
  let current = '';
  for (const ch of line) {
    if (Buffer.byteLength(current + ch, 'utf8') > (parts.length ? 74 : 75)) {
      parts.push(current);
      current = ch;
    } else current += ch;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

export function buildIcs(times, url) {
  const [cer, rec] = VENUES;
  const description = [
    'Una noche bajo las estrellas.',
    `${cer.kind}: 1:00 PM — ${cer.place}, ${cer.location}. ${cer.mapsUrl}`,
    `${rec.kind}: ${rec.place}, ${rec.location}. ${rec.mapsUrl}`,
    `Invitación: ${url}/`,
  ].join('\n');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//XV Ambar Azul Munoz Lira//Invitacion//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:xv-ambar-munoz-lira-${icsDate(times.eventStart)}@invitacion`,
    `DTSTAMP:${icsDate(new Date().toISOString())}`,
    `DTSTART:${icsDate(times.eventStart)}`,
    `DTEND:${icsDate(times.eventEnd)}`,
    `SUMMARY:${icsText(`${EVENT.title} — ${EVENT.name}`)}`,
    `LOCATION:${icsText(`${cer.place}, ${cer.location}`)}`,
    `DESCRIPTION:${icsText(description)}`,
    `URL:${url}/`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:Mañana son los XV años de Ámbar',
    'TRIGGER:-P1D',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}
