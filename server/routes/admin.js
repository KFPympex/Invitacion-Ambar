import crypto from 'node:crypto';
import express from 'express';
import { deriveTimes, validateSettingsPatch, timelineWithInstants, keepAwakeStatus } from '../settings.js';
import { computeState } from '../../public/js/state.js';
import { HttpError, requireText, toCsv } from '../lib/validate.js';
import { removePhotoFiles, baseUrl } from './public.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0/O/1/I para evitar confusiones
function newCode() {
  const bytes = crypto.randomBytes(8);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}
const idParam = (req) => Number(req.params.id) || 0;

const SQL = {
  statsRsvp: `SELECT
      COUNT(*) AS responses,
      COALESCE(SUM(attending), 0) AS attending,
      COALESCE(SUM(CASE WHEN attending = 0 THEN 1 ELSE 0 END), 0) AS declined,
      COALESCE(SUM(CASE WHEN attending = 1 THEN 1 + companions ELSE 0 END), 0) AS totalPeople,
      COALESCE(SUM(CASE WHEN attending = 1 THEN companions ELSE 0 END), 0) AS companions
    FROM rsvps`,
  statsGuests: `SELECT COUNT(*) AS invited, COALESCE(SUM(seats), 0) AS seats,
      (SELECT COUNT(*) FROM rsvps WHERE guest_id IS NOT NULL) AS responded FROM guests`,
  statsSongs: 'SELECT COUNT(*) AS count, COALESCE(SUM(votes), 0) AS votes FROM songs',
  statsPhotos: `SELECT
      COALESCE(SUM(status = 'pending'), 0) AS pending,
      COALESCE(SUM(status = 'approved'), 0) AS approved,
      COALESCE(SUM(status = 'rejected'), 0) AS rejected,
      COUNT(DISTINCT owner_hash) AS uploaders,
      COALESCE(SUM(bytes), 0) AS bytes
    FROM photos`,
  recentRsvp: 'SELECT name, attending, companions, updated_at FROM rsvps ORDER BY updated_at DESC LIMIT 5',

  guestsList: `SELECT g.id, g.code, g.name, g.seats, g.created_at,
      r.attending, r.companions, r.comment, r.updated_at AS responded_at
    FROM guests g LEFT JOIN rsvps r ON r.guest_id = g.id ORDER BY g.name COLLATE NOCASE`,
  guestInsert: 'INSERT INTO guests (code, name, seats) VALUES (?, ?, ?)',
  guestUpdate: 'UPDATE guests SET name = ?, seats = ? WHERE id = ?',
  guestDelete: 'DELETE FROM guests WHERE id = ?',
  guestUnlink: 'UPDATE rsvps SET guest_id = NULL WHERE guest_id = ?',
  guestByCode: 'SELECT id FROM guests WHERE code = ?',

  rsvpList: `SELECT r.id, r.name, r.attending, r.companions, r.comment, r.created_at, r.updated_at,
      g.code AS guest_code, g.seats AS guest_seats, g.name AS guest_name
    FROM rsvps r LEFT JOIN guests g ON g.id = r.guest_id ORDER BY r.updated_at DESC`,
  rsvpDelete: 'DELETE FROM rsvps WHERE id = ?',

  songList: 'SELECT id, title, artist, guest_name, votes, deezer_id, cover_url, created_at FROM songs ORDER BY votes DESC, id DESC',
  songDelete: 'DELETE FROM songs WHERE id = ?',

  photoList: `SELECT id, url, thumb_url, width, height, bytes, uploader_name, status, created_at, reviewed_at,
      substr(owner_hash, 1, 8) AS device FROM photos WHERE (? = 'all' OR status = ?) ORDER BY id DESC LIMIT 500`,
  photoById: 'SELECT * FROM photos WHERE id = ?',
  photoStatus: "UPDATE photos SET status = ?, reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?",
  photoDelete: 'DELETE FROM photos WHERE id = ?',
};

export function adminRouter(ctx, limit) {
  const { db, settings, storage, auth } = ctx;
  const r = express.Router();

  // ───────── Autenticación ─────────
  r.post('/login', limit('login', 10, 15 * 60e3), async (req, res) => {
    if (!auth.checkPassword(req.body?.password)) throw new HttpError(401, 'Contraseña incorrecta.');
    await auth.login(res);
    res.json({ ok: true });
  });

  r.post('/logout', async (req, res) => {
    await auth.logout(req, res);
    res.json({ ok: true });
  });

  r.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    return auth.require(req, res, next);
  });

  r.get('/me', (req, res) => res.json({ ok: true, storage: storage.name, database: db.remote ? 'turso' : 'local' }));

  // ───────── Estadísticas ─────────
  const keepAwakeInfo = (s) => ({ ...keepAwakeStatus(s, ctx.now()), available: !!ctx.cfg.keepAliveUrl });

  r.get('/stats', async (req, res) => {
    const s = await settings.all();
    const times = deriveTimes(s);
    const [rsvp, guests, songs, photos, recent] = await Promise.all([
      db.get(SQL.statsRsvp),
      db.get(SQL.statsGuests),
      db.get(SQL.statsSongs),
      db.get(SQL.statsPhotos),
      db.all(SQL.recentRsvp),
    ]);
    res.json({ rsvp, guests, songs, photos, recent, state: computeState(times, ctx.now()), times, keepAwake: keepAwakeInfo(s) });
  });

  // ───────── Configuración del evento ─────────
  r.get('/settings', async (req, res) => {
    const s = await settings.all();
    res.json({ settings: s, times: deriveTimes(s), timeline: timelineWithInstants(s), publicUrl: baseUrl(ctx, req), keepAwake: keepAwakeInfo(s) });
  });

  r.put('/settings', async (req, res) => {
    const patch = validateSettingsPatch(req.body);
    const merged = { ...(await settings.all()), ...patch };
    if ((merged.endDate && !merged.endTime) || (!merged.endDate && merged.endTime)) {
      throw new HttpError(400, 'Para la hora de cierre indica fecha y hora, o deja ambas vacías.');
    }
    if (merged.endDate && merged.endTime && deriveTimes(merged).endEstimated) {
      throw new HttpError(400, 'La hora de cierre debe ser posterior al inicio del evento.');
    }
    const s = await settings.update(patch);
    res.json({ settings: s, times: deriveTimes(s), timeline: timelineWithInstants(s), keepAwake: keepAwakeInfo(s) });
  });

  // ───────── Invitados (lista con lugares asignados) ─────────
  const guestInput = (body) => {
    const name = requireText(body, 'name', 'Nombre del invitado o familia', { min: 2, max: 80 });
    const seats = body?.seats;
    if (!Number.isInteger(seats) || seats < 1 || seats > 20) throw new HttpError(400, 'Lugares: número entre 1 y 20.');
    return { name, seats };
  };

  r.get('/guests', async (req, res) => res.json({ guests: await db.all(SQL.guestsList), publicUrl: baseUrl(ctx, req) }));

  r.post('/guests', async (req, res) => {
    const { name, seats } = guestInput(req.body);
    let code;
    do code = newCode();
    while (await db.get(SQL.guestByCode, [code]));
    const info = await db.run(SQL.guestInsert, [code, name, seats]);
    res.status(201).json({ ok: true, id: info.lastInsertRowid, code });
  });

  r.put('/guests/:id', async (req, res) => {
    const { name, seats } = guestInput(req.body);
    const info = await db.run(SQL.guestUpdate, [name, seats, idParam(req)]);
    if (!info.changes) throw new HttpError(404, 'Invitado no encontrado.');
    res.json({ ok: true });
  });

  r.delete('/guests/:id', async (req, res) => {
    const id = idParam(req);
    const changes = await db.transaction(async (t) => {
      await t.run(SQL.guestUnlink, [id]); // la confirmación se conserva sin enlace
      return (await t.run(SQL.guestDelete, [id])).changes;
    });
    if (!changes) throw new HttpError(404, 'Invitado no encontrado.');
    res.json({ ok: true });
  });

  // ───────── Confirmaciones ─────────
  r.get('/rsvps', async (req, res) => res.json({ rsvps: await db.all(SQL.rsvpList) }));

  r.get('/rsvps.csv', async (req, res) => {
    const rows = (await db.all(SQL.rsvpList)).map((x) => [
      x.name,
      x.attending ? 'Sí' : 'No',
      x.attending ? x.companions : 0,
      x.attending ? 1 + x.companions : 0,
      x.guest_name || '',
      x.guest_seats || '',
      x.comment || '',
      x.updated_at,
    ]);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="confirmaciones-xv-ambar.csv"');
    res.send(
      toCsv(['Nombre', 'Asiste', 'Acompañantes', 'Total personas', 'Invitación', 'Lugares asignados', 'Comentario', 'Actualizado'], rows),
    );
  });

  r.delete('/rsvps/:id', async (req, res) => {
    const info = await db.run(SQL.rsvpDelete, [idParam(req)]);
    if (!info.changes) throw new HttpError(404, 'Confirmación no encontrada.');
    res.json({ ok: true });
  });

  // ───────── Canciones ─────────
  r.get('/songs', async (req, res) => res.json({ songs: await db.all(SQL.songList) }));

  r.get('/songs.csv', async (req, res) => {
    const rows = (await db.all(SQL.songList)).map((x) => [
      x.title,
      x.artist,
      x.votes,
      x.guest_name || '',
      x.deezer_id ? `https://www.deezer.com/track/${x.deezer_id}` : '',
      x.created_at,
    ]);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="canciones-xv-ambar.csv"');
    res.send(toCsv(['Canción', 'Artista', 'Votos', 'Sugerida por', 'Enlace Deezer', 'Fecha'], rows));
  });

  r.delete('/songs/:id', async (req, res) => {
    const info = await db.run(SQL.songDelete, [idParam(req)]);
    if (!info.changes) throw new HttpError(404, 'Canción no encontrada.');
    res.json({ ok: true });
  });

  // ───────── Moderación de fotografías ─────────
  const STATUSES = ['pending', 'approved', 'rejected'];

  async function deletePhoto(id) {
    const photo = await db.get(SQL.photoById, [id]);
    if (!photo) return false;
    await removePhotoFiles(storage, photo);
    await db.run(SQL.photoDelete, [id]);
    return true;
  }

  r.get('/photos', async (req, res) => {
    const status = STATUSES.includes(req.query.status) ? req.query.status : 'all';
    res.json({ photos: await db.all(SQL.photoList, [status, status]) });
  });

  r.post('/photos/:id/status', async (req, res) => {
    const status = req.body?.status;
    if (!STATUSES.includes(status)) throw new HttpError(400, 'Estado inválido.');
    const info = await db.run(SQL.photoStatus, [status, idParam(req)]);
    if (!info.changes) throw new HttpError(404, 'Fotografía no encontrada.');
    res.json({ ok: true });
  });

  r.post('/photos/bulk', async (req, res) => {
    const { ids, action } = req.body || {};
    if (!Array.isArray(ids) || ids.length > 500 || !ids.every(Number.isInteger)) throw new HttpError(400, 'Selección inválida.');
    if (!['approved', 'rejected', 'pending', 'delete'].includes(action)) throw new HttpError(400, 'Acción inválida.');
    let done = 0;
    for (const id of ids) {
      if (action === 'delete') done += (await deletePhoto(id)) ? 1 : 0;
      else done += (await db.run(SQL.photoStatus, [action, id])).changes;
    }
    res.json({ ok: true, done });
  });

  r.delete('/photos/:id', async (req, res) => {
    if (!(await deletePhoto(idParam(req)))) throw new HttpError(404, 'Fotografía no encontrada.');
    res.json({ ok: true });
  });

  return r;
}
