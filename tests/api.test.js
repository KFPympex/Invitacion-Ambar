import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../server/config.js';
import { createApp } from '../server/app.js';
import { zonedToUtc } from '../server/lib/time.js';
import { stripJpegMetadata, imageSize, detectImage } from '../server/lib/images.js';
import { createDeezer, DeezerUnavailable } from '../server/lib/deezer.js';

const PASSWORD = 'contraseña-de-prueba-123';
const clock = { t: Date.parse('2026-11-25T18:00:00Z') };
let server, base, tmp, close;
let adminCookie = '';

function pngBuffer(w, h, seed = 0) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'ascii');
  ihdr.writeUInt32BE(w, 8);
  ihdr.writeUInt32BE(h, 12);
  ihdr[16] = 8; ihdr[17] = 2;
  const extra = Buffer.from(`seed-${seed}`);
  return Buffer.concat([sig, ihdr, extra]);
}

function jpegWithExif(w, h) {
  const soi = Buffer.from([0xff, 0xd8]);
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const exifPayload = Buffer.from('Exif\0\0GPS-LATITUDE-20.55-LONGITUDE-99.36');
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.from([0, exifPayload.length + 2]), exifPayload]);
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x0c, 3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0, 0x12, 0x34, 0x56, 0xff, 0xd9]);
  return Buffer.concat([soi, app0, app1, sof, sos]);
}

async function req(method, url, { body, headers = {}, form } = {}) {
  const opts = { method, headers: { ...headers } };
  if (form) opts.body = form;
  else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(base + url, opts);
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : await res.text();
  return { status: res.status, data, headers: res.headers };
}
const admin = (method, url, opts = {}) => req(method, url, { ...opts, headers: { ...(opts.headers || {}), Cookie: adminCookie } });

// Deezer simulado (las pruebas no dependen de internet)
const COVER = 'https://cdn-images.dzcdn.net/images/cover/abc123/56x56-000000-80-0-0.jpg';
const CATALOG = {
  101: { id: 101, title: 'Como La Flor', artist: 'Selena', album: 'Entre a Mi Mundo', cover: COVER },
  102: { id: 102, title: 'Vals de Prueba', artist: 'Orquesta', album: 'Valses', cover: null },
};
const fakeDeezer = {
  failNext: false,
  async search(q) {
    if (this.failNext) {
      this.failNext = false;
      throw new DeezerUnavailable('La búsqueda no está disponible ahora.');
    }
    return Object.values(CATALOG).filter((t) => t.title.toLowerCase().includes(q.toLowerCase()));
  },
  async track(id) {
    return CATALOG[id] || null;
  },
};

const OWNER_A = 'a'.repeat(48);
const OWNER_B = 'b'.repeat(48);

function photoForm(buf, { consent = 'true', name = 'Tía Rosa', mime = 'image/png' } = {}) {
  const fd = new FormData();
  fd.append('consent', consent);
  fd.append('name', name);
  fd.append('image', new Blob([buf], { type: mime }), 'foto.png');
  return fd;
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xv-test-'));
  const cfg = loadConfig({
    ADMIN_PASSWORD: PASSWORD,
    DATA_DIR: path.join(tmp, 'data'),
    UPLOAD_DIR: path.join(tmp, 'uploads'),
    NODE_ENV: 'test',
    STORAGE_DRIVER: 'local',
    TURSO_DATABASE_URL: '',
    now: () => clock.t,
  });
  cfg.deezer = fakeDeezer;
  const created = await createApp(cfg);
  close = created.close;
  await new Promise((resolve) => {
    server = created.app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server?.closeAllConnections?.();
  await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
  close?.();
  try {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* Windows puede mantener bloqueado el archivo unos instantes; es una carpeta temporal */
  }
});

// ─────────────── Utilidades ───────────────
test('zona horaria: 13:00 en Ciudad de México = 19:00 UTC (sin horario de verano)', () => {
  assert.equal(new Date(zonedToUtc('2027-01-16', '13:00')).toISOString(), '2027-01-16T19:00:00.000Z');
  assert.equal(new Date(zonedToUtc('2027-07-10', '13:00')).toISOString(), '2027-07-10T19:00:00.000Z');
});

test('imágenes: detecta formato, dimensiones y elimina EXIF/GPS', () => {
  const jpg = jpegWithExif(800, 600);
  assert.equal(detectImage(jpg).ext, 'jpg');
  assert.deepEqual(imageSize(jpg, 'jpg'), { width: 800, height: 600 });
  const clean = stripJpegMetadata(jpg);
  assert.ok(!clean.includes(Buffer.from('GPS-LATITUDE')));
  assert.deepEqual(imageSize(clean, 'jpg'), { width: 800, height: 600 });
  assert.equal(detectImage(Buffer.from('<svg>' + ' '.repeat(40))), null);
});

// ─────────────── Configuración y fases ───────────────
test('sin fecha configurada la invitación queda en estado "pending"', async () => {
  const { status, data } = await req('GET', '/api/config');
  assert.equal(status, 200);
  assert.equal(data.state.phase, 'pending');
  assert.equal(data.event.eventStart, null);
  assert.equal(data.gallery.unlocked, false);
  assert.equal(data.venues[0].mapsUrl, 'https://maps.app.goo.gl/tWM6BHbTmWwa441ZA');
  assert.equal(data.venues[1].mapsUrl, 'https://maps.app.goo.gl/pKqBsGm8ywGXU7qJ6');
});

test('el panel exige autenticación y rechaza contraseñas incorrectas', async () => {
  assert.equal((await req('GET', '/api/admin/stats')).status, 401);
  assert.equal((await req('POST', '/api/admin/login', { body: { password: 'nope' } })).status, 401);
  const ok = await req('POST', '/api/admin/login', { body: { password: PASSWORD } });
  assert.equal(ok.status, 200);
  const cookie = ok.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Strict/i);
  adminCookie = cookie.split(';')[0];
  assert.equal((await admin('GET', '/api/admin/stats')).status, 200);
});

test('rechaza escrituras desde otro origen', async () => {
  const r = await req('POST', '/api/songs', { body: { title: 'x', artist: 'y' }, headers: { Origin: 'https://malicioso.example' } });
  assert.equal(r.status, 403);
});

test('admin configura la fecha (hora de México) y se calculan los instantes', async () => {
  const bad = await admin('PUT', '/api/admin/settings', { body: { eventDate: '2026-02-30' } });
  assert.equal(bad.status, 400);
  const { status, data } = await admin('PUT', '/api/admin/settings', {
    body: { eventDate: '2026-12-12', startTime: '13:00', maxCompanionsDefault: 2 },
  });
  assert.equal(status, 200);
  assert.equal(data.times.eventStart, '2026-12-12T19:00:00.000Z');
  assert.equal(data.times.dayStart, '2026-12-12T06:00:00.000Z');
  assert.equal(data.times.galleryUnlockAt, '2026-12-12T06:00:00.000Z');
  assert.equal(data.times.eventEnd, '2026-12-13T07:00:00.000Z');
  const pub = await req('GET', '/api/config');
  assert.equal(pub.data.state.phase, 'before');
  assert.equal(pub.data.rsvp.open, true);
});

test('calendario .ics y código QR', async () => {
  const ics = await req('GET', '/api/calendar.ics');
  assert.equal(ics.status, 200);
  assert.match(ics.data, /DTSTART:20261212T190000Z/);
  assert.match(ics.data, /Parroquia de San Bernardino de Siena/);
  const qr = await req('GET', '/api/qr.svg');
  assert.equal(qr.status, 200);
  assert.match(qr.data, /<svg/);
});

// ─────────────── RSVP ───────────────
test('RSVP: validación, registro, duplicados y edición con token', async () => {
  const invalid = await req('POST', '/api/rsvp', { body: { name: 'A', attending: true } });
  assert.equal(invalid.status, 400);
  const tooMany = await req('POST', '/api/rsvp', { body: { name: 'Laura Pérez', attending: true, companions: 5 } });
  assert.equal(tooMany.status, 400);

  const first = await req('POST', '/api/rsvp', { body: { name: 'Laura Pérez', attending: true, companions: 2, comment: 'Sin nueces' } });
  assert.equal(first.status, 201);
  assert.ok(first.data.editToken);

  const dup = await req('POST', '/api/rsvp', { body: { name: '  laura   PEREZ ', attending: false } });
  assert.equal(dup.status, 409);

  const edit = await req('POST', '/api/rsvp', {
    body: { name: 'Laura Pérez', attending: true, companions: 1, editToken: first.data.editToken },
  });
  assert.equal(edit.status, 200);
  assert.equal(edit.data.updated, true);

  const declined = await req('POST', '/api/rsvp', { body: { name: 'Mario Ruiz', attending: false, companions: 3 } });
  assert.equal(declined.status, 201);
  assert.equal(declined.data.rsvp.companions, 0);

  const stats = await admin('GET', '/api/admin/stats');
  assert.equal(stats.data.rsvp.responses, 2);
  assert.equal(stats.data.rsvp.totalPeople, 2);
});

test('RSVP con invitación personalizada respeta los lugares asignados', async () => {
  const g = await admin('POST', '/api/admin/guests', { body: { name: 'Familia Hernández', seats: 4 } });
  assert.equal(g.status, 201);
  const code = g.data.code;
  const cfg = await req('GET', `/api/config?i=${code}`);
  assert.equal(cfg.data.guest.maxCompanions, 3);
  const over = await req('POST', '/api/rsvp', { body: { name: 'Familia Hernández', attending: true, companions: 4, inviteCode: code } });
  assert.equal(over.status, 400);
  const ok = await req('POST', '/api/rsvp', { body: { name: 'Familia Hernández', attending: true, companions: 3, inviteCode: code } });
  assert.equal(ok.status, 201);
  // Mismo enlace desde otro dispositivo: actualiza, no duplica
  const again = await req('POST', '/api/rsvp', { body: { name: 'Familia Hernández', attending: true, companions: 2, inviteCode: code } });
  assert.equal(again.status, 200);
  const list = await admin('GET', '/api/admin/rsvps');
  assert.equal(list.data.rsvps.filter((r) => r.guest_code === code).length, 1);
  const bad = await req('POST', '/api/rsvp', { body: { name: 'Otro', attending: true, inviteCode: 'ZZZZZZZZ' } });
  assert.equal(bad.status, 400);
});

test('el CSV de confirmaciones está protegido y neutraliza fórmulas', async () => {
  await req('POST', '/api/rsvp', { body: { name: '=HYPERLINK("x")', attending: false } });
  assert.equal((await req('GET', '/api/admin/rsvps.csv')).status, 401);
  const csv = await admin('GET', '/api/admin/rsvps.csv');
  assert.equal(csv.status, 200);
  assert.match(csv.data, /'=HYPERLINK/);
});

// ─────────────── Canciones ───────────────
test('canciones: registro y votos para duplicados', async () => {
  const a = await req('POST', '/api/songs', { body: { title: 'Mi canción', artist: 'Artista Uno', guestName: 'Pepe' } });
  assert.equal(a.status, 201);
  const b = await req('POST', '/api/songs', { body: { title: 'mi  CANCIÓN', artist: 'artista uno' } });
  assert.equal(b.data.duplicate, true);
  const missing = await req('POST', '/api/songs', { body: { title: '', artist: 'X' } });
  assert.equal(missing.status, 400);
  const list = await admin('GET', '/api/admin/songs');
  assert.equal(list.data.songs.length, 1);
  assert.equal(list.data.songs[0].votes, 2);
  const pub = await req('GET', '/api/songs');
  assert.equal(pub.data.songs[0].guest_name, undefined, 'no expone nombres de invitados');
});

// ─────────────── Galería ───────────────
test('galería bloqueada antes del día del evento', async () => {
  const r = await req('POST', '/api/photos', { form: photoForm(pngBuffer(1200, 800)), headers: { 'X-Owner-Token': OWNER_A } });
  assert.equal(r.status, 403);
});

test('vista previa simulada sólo para administradores', async () => {
  const pub = await req('GET', '/api/config?sim=live');
  assert.equal(pub.data.simulated, null);
  assert.equal(pub.data.state.phase, 'before');
  const adm = await admin('GET', '/api/config?sim=live');
  assert.equal(adm.data.simulated, 'live');
  assert.equal(adm.data.state.phase, 'live');
});

test('el día del evento se desbloquea la galería; moderación y borrado propio', async () => {
  clock.t = Date.parse('2026-12-12T15:00:00Z'); // 9:00 AM en México, día del evento
  let cfg = await req('GET', '/api/config');
  assert.equal(cfg.data.state.phase, 'today');
  assert.equal(cfg.data.gallery.unlocked, true);

  const noConsent = await req('POST', '/api/photos', { form: photoForm(pngBuffer(1200, 800), { consent: 'false' }), headers: { 'X-Owner-Token': OWNER_A } });
  assert.equal(noConsent.status, 400);

  const fake = await req('POST', '/api/photos', { form: photoForm(Buffer.from('<?php echo 1; ?>'.padEnd(64, ' '))), headers: { 'X-Owner-Token': OWNER_A } });
  assert.equal(fake.status, 400);

  const noOwner = await req('POST', '/api/photos', { form: photoForm(pngBuffer(1200, 800)) });
  assert.equal(noOwner.status, 400);

  const up = await req('POST', '/api/photos', { form: photoForm(pngBuffer(1200, 800, 1)), headers: { 'X-Owner-Token': OWNER_A } });
  assert.equal(up.status, 201);
  assert.equal(up.data.photo.status, 'pending');
  const id = up.data.photo.id;

  const dup = await req('POST', '/api/photos', { form: photoForm(pngBuffer(1200, 800, 1)), headers: { 'X-Owner-Token': OWNER_A } });
  assert.equal(dup.status, 409);

  const jpg = await req('POST', '/api/photos', { form: photoForm(jpegWithExif(640, 480), { mime: 'image/jpeg' }), headers: { 'X-Owner-Token': OWNER_B } });
  assert.equal(jpg.status, 201);
  const stored = fs.readFileSync(path.join(tmp, 'uploads', jpg.data.photo.url.replace('/media/', '')));
  assert.ok(!stored.includes(Buffer.from('GPS-LATITUDE')), 'se eliminan metadatos GPS');

  // Pendiente: invisible al público, visible para su dueño
  let pub = await req('GET', '/api/photos');
  assert.equal(pub.data.photos.length, 0);
  let mine = await req('GET', '/api/photos', { headers: { 'X-Owner-Token': OWNER_A } });
  assert.equal(mine.data.mine.length, 1);

  // Aprobación
  assert.equal((await admin('POST', `/api/admin/photos/${id}/status`, { body: { status: 'approved' } })).status, 200);
  pub = await req('GET', '/api/photos');
  assert.equal(pub.data.photos.length, 1);
  assert.equal(pub.data.photos[0].owner_hash, undefined, 'no expone identificadores');
  const media = await fetch(base + pub.data.photos[0].url);
  assert.equal(media.status, 200);

  // Otro dispositivo no puede borrarla; el dueño sí
  assert.equal((await req('DELETE', `/api/photos/${id}`, { headers: { 'X-Owner-Token': OWNER_B } })).status, 404);
  assert.equal((await req('DELETE', `/api/photos/${id}`, { headers: { 'X-Owner-Token': OWNER_A } })).status, 200);
  pub = await req('GET', '/api/photos');
  assert.equal(pub.data.photos.length, 0);

  // Eliminación por administrador
  assert.equal((await admin('DELETE', `/api/admin/photos/${jpg.data.photo.id}`)).status, 200);
  assert.equal((await admin('GET', '/api/admin/photos?status=all')).data.photos.length, 0);
});

test('durante el evento: "live", RSVP cerrado y canciones abiertas', async () => {
  clock.t = Date.parse('2026-12-12T20:00:00Z'); // 2:00 PM México
  const cfg = await req('GET', '/api/config');
  assert.equal(cfg.data.state.phase, 'live');
  assert.equal(cfg.data.rsvp.open, false);
  assert.equal(cfg.data.songs.open, true);
  const r = await req('POST', '/api/rsvp', { body: { name: 'Tarde Llegada', attending: true } });
  assert.equal(r.status, 403);
});

test('después del evento: agradecimiento, galería conservada y canciones cerradas', async () => {
  clock.t = Date.parse('2026-12-14T00:00:00Z');
  const cfg = await req('GET', '/api/config');
  assert.equal(cfg.data.state.phase, 'after');
  assert.equal(cfg.data.gallery.unlocked, true);
  assert.equal(cfg.data.songs.open, false);
  const s = await req('POST', '/api/songs', { body: { title: 'Tarde', artist: 'X' } });
  assert.equal(s.status, 403);
});

test('cerrar sesión invalida la cookie', async () => {
  await admin('POST', '/api/admin/logout');
  assert.equal((await admin('GET', '/api/admin/stats')).status, 401);
});

test('producción exige Turso y contraseña segura', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'production', ADMIN_PASSWORD: 'una-contraseña-larga', TURSO_DATABASE_URL: '' }), /TURSO_DATABASE_URL/);
  assert.throws(() => loadConfig({ NODE_ENV: 'production', ADMIN_PASSWORD: 'corta', TURSO_DATABASE_URL: 'libsql://x.turso.io' }), /10 caracteres/);
  assert.throws(() => loadConfig({ NODE_ENV: 'production', ADMIN_PASSWORD: 'una-contraseña-larga', TURSO_DATABASE_URL: 'x.turso.io' }), /libsql:\/\//);
  const ok = loadConfig({ NODE_ENV: 'production', ADMIN_PASSWORD: 'una-contraseña-larga', TURSO_DATABASE_URL: 'libsql://x.turso.io', TURSO_AUTH_TOKEN: 't' });
  assert.equal(ok.secureCookies, true);
});

test('healthz consulta la base de datos', async () => {
  const r = await req('GET', '/healthz');
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, true);
});

test('borrar un invitado conserva su confirmación', async () => {
  clock.t = Date.parse('2026-11-25T18:00:00Z');
  const login = await req('POST', '/api/admin/login', { body: { password: PASSWORD } });
  adminCookie = login.headers.get('set-cookie').split(';')[0];
  const g = await admin('POST', '/api/admin/guests', { body: { name: 'Familia Borrable', seats: 2 } });
  await req('POST', '/api/rsvp', { body: { name: 'Familia Borrable', attending: true, companions: 1, inviteCode: g.data.code } });
  assert.equal((await admin('DELETE', `/api/admin/guests/${g.data.id}`)).status, 200);
  const list = await admin('GET', '/api/admin/rsvps');
  const row = list.data.rsvps.find((x) => x.name === 'Familia Borrable');
  assert.ok(row);
  assert.equal(row.guest_code, null);
});

// ─────────────── Canciones: buscador Deezer y selector ───────────────
test('cliente Deezer: mapea resultados, filtra portadas no confiables, usa caché y detecta saturación', async () => {
  let calls = 0;
  const fakeFetch = async (url) => {
    calls++;
    if (url.includes('saturado')) return { ok: true, json: async () => ({ error: { code: 4, message: 'Quota limit exceeded' } }) };
    if (url.includes('/track/55')) return { ok: true, json: async () => ({ id: 55, title: 'Uno', artist: { name: 'A' }, album: { title: 'X', cover_small: COVER } }) };
    return {
      ok: true,
      json: async () => ({
        data: [
          { id: 1, title: 'Canción\u0007 Uno', artist: { name: 'Artista' }, album: { title: 'Disco', cover_small: COVER } },
          { id: 2, title: 'Canción Uno', artist: { name: 'Artista' }, album: { title: 'Repetida', cover_small: COVER } },
          { id: 3, title: 'Otra', artist: { name: 'B' }, album: { title: 'D', cover_small: 'https://malicioso.example/x.jpg' } },
          { id: 'x', title: 'Inválida' },
        ],
      }),
    };
  };
  const dz = createDeezer({ fetchImpl: fakeFetch });
  const r = await dz.search('cancion');
  assert.equal(r.length, 2, 'quita duplicados y registros inválidos');
  assert.equal(r[0].title, 'Canción Uno');
  assert.equal(r[0].cover, COVER);
  assert.equal(r[1].cover, null, 'descarta portadas de otros dominios');
  await dz.search('CANCION');
  assert.equal(calls, 1, 'la segunda búsqueda sale de la caché');
  assert.deepEqual(await dz.search('a'), [], 'ignora búsquedas de 1 letra');
  await assert.rejects(dz.search('saturado'), DeezerUnavailable);
  assert.equal((await dz.track(55)).title, 'Uno');
});

test('búsqueda de canciones vía servidor y error amable si Deezer falla', async () => {
  clock.t = Date.parse('2026-11-25T18:00:00Z');
  const ok = await req('GET', '/api/songs/search?q=flor');
  assert.equal(ok.status, 200);
  assert.equal(ok.data.results[0].artist, 'Selena');
  fakeDeezer.failNext = true;
  const down = await req('GET', '/api/songs/search?q=flor');
  assert.equal(down.status, 503);
  assert.match(down.data.error, /no está disponible/);
});

test('al elegir del buscador se guardan los datos oficiales de Deezer (no los del navegador)', async () => {
  const r = await req('POST', '/api/songs', { body: { deezerId: 101, title: '<script>falso</script>', artist: 'Falso', guestName: 'Ana' } });
  assert.equal(r.status, 201);
  assert.equal(r.data.song.title, 'Como La Flor');
  const again = await req('POST', '/api/songs', { body: { deezerId: 101 } });
  assert.equal(again.data.duplicate, true);
  const manualSame = await req('POST', '/api/songs', { body: { title: 'como la flor', artist: 'SELENA' } });
  assert.equal(manualSame.data.duplicate, true, 'la captura manual también suma voto');
  const bad = await req('POST', '/api/songs', { body: { deezerId: 'abc', title: 'x', artist: 'y' } });
  assert.equal(bad.status, 400);
  const top = await req('GET', '/api/songs');
  const flor = top.data.songs.find((s) => s.title === 'Como La Flor');
  assert.equal(flor.votes, 3);
  assert.equal(flor.cover_url, COVER);
  const list = await admin('GET', '/api/admin/songs');
  assert.equal(list.data.songs.find((s) => s.title === 'Como La Flor').deezer_id, 101);
});

test('selector de canciones: solo el día del evento y cerradas', async () => {
  clock.t = Date.parse('2026-11-25T18:00:00Z'); // antes del día
  assert.equal((await admin('PUT', '/api/admin/settings', { body: { songsMode: 'eventDay' } })).status, 200);
  let cfg = await req('GET', '/api/config');
  assert.equal(cfg.data.songs.open, false);
  assert.equal(cfg.data.songs.reason, 'notYet');
  let post = await req('POST', '/api/songs', { body: { deezerId: 102 } });
  assert.equal(post.status, 403);
  assert.match(post.data.error, /día de la fiesta/);

  clock.t = Date.parse('2026-12-12T15:00:00Z'); // día del evento
  cfg = await req('GET', '/api/config');
  assert.equal(cfg.data.songs.open, true);
  post = await req('POST', '/api/songs', { body: { deezerId: 102 } });
  assert.equal(post.status, 201);

  assert.equal((await admin('PUT', '/api/admin/settings', { body: { songsMode: 'closed' } })).status, 200);
  cfg = await req('GET', '/api/config');
  assert.equal(cfg.data.songs.reason, 'closed');
  assert.equal((await req('POST', '/api/songs', { body: { title: 'x', artist: 'y' } })).status, 403);

  assert.equal((await admin('PUT', '/api/admin/settings', { body: { songsMode: 'otro' } })).status, 400);
  await admin('PUT', '/api/admin/settings', { body: { songsMode: 'open' } });
  clock.t = Date.parse('2026-11-25T18:00:00Z');
});

test('datos corregidos: nombre, papás y parroquia (y textos ya guardados se actualizan)', async () => {
  const cfg = await req('GET', '/api/config');
  assert.equal(cfg.data.event.name, 'Ámbar Azul Muñoz Lira');
  assert.deepEqual(cfg.data.event.parents, ['Josué Muñoz Fuentes', 'Lizbeth Lira Lugo']);
  assert.equal(cfg.data.venues[0].place, 'Parroquia de San Bernardino de Siena');
  assert.equal(JSON.stringify(cfg.data).includes('Iglesia del Centro'), false);
});

test('migración de textos guardados con el nombre anterior de la iglesia', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xv-mig-'));
  const { openDb } = await import('../server/db.js');
  let db = await openDb({ dataDir: dir });
  await db.run('INSERT INTO settings (key, value) VALUES (?, ?)', [
    'faq',
    JSON.stringify([{ q: '¿Dónde?', a: 'En la Iglesia del Centro. Te espera Ámbar Muñoz Lira.' }]),
  ]);
  db.close();
  db = await openDb({ dataDir: dir }); // al reabrir se aplica la migración
  const row = await db.get("SELECT value FROM settings WHERE key = 'faq'");
  assert.match(row.value, /Parroquia de San Bernardino de Siena/);
  assert.match(row.value, /Ámbar Azul Muñoz Lira/);
  db.close();
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* temporal */ }
});

// ─────────────── Vista previa (WhatsApp) y secciones opcionales ───────────────
test('la página principal trae metadatos de vista previa con imagen absoluta y fecha', async () => {
  const r = await req('GET', '/');
  assert.equal(r.status, 200);
  assert.ok(!r.data.includes('{{OG_'), 'no quedan marcadores sin llenar');
  assert.ok(r.data.includes(`<meta property="og:image" content="${base}/assets/og.jpg?v=`), 'imagen con URL absoluta');
  assert.match(r.data, /og:description" content="Una noche bajo las estrellas\. Sábado, 12 de diciembre de 2026 · 1:00 PM · Tasquillo, Hidalgo/);
  const img = await fetch(`${base}/assets/og.jpg`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
});

test('enlace personalizado: la vista previa saluda al invitado (con HTML escapado)', async () => {
  const login = await req('POST', '/api/admin/login', { body: { password: PASSWORD } });
  adminCookie = login.headers.get('set-cookie').split(';')[0];
  const g = await admin('POST', '/api/admin/guests', { body: { name: 'Familia "Ruiz" <b>', seats: 2 } });
  const r = await req('GET', `/?i=${g.data.code}`);
  assert.match(r.data, /og:title" content="Familia &quot;Ruiz&quot; &lt;b&gt;, estás invitado\(a\) a Mis XV Años"/);
  assert.ok(r.data.includes(`og:url" content="${base}/?i=${g.data.code}"`), 'og:url conserva el código personal');
  assert.ok(!r.data.includes('<b>,'));
});

test('secciones opcionales: ocultas por defecto, visibles al activarlas y validadas', async () => {
  let cfg = await req('GET', '/api/config');
  assert.deepEqual(cfg.data.sections, { dressCode: null, gifts: null, godparents: null });

  const bad = await admin('PUT', '/api/admin/settings', {
    body: { gifts: { enabled: true, title: 'Regalos', text: '', items: [{ label: 'Tienda', detail: '', url: 'javascript:alert(1)' }] } },
  });
  assert.equal(bad.status, 400);

  const ok = await admin('PUT', '/api/admin/settings', {
    body: {
      dressCode: { enabled: true, text: 'Formal', swatch: true },
      gifts: { enabled: true, title: 'Mesa de regalos', text: '', items: [{ label: 'Tienda X', detail: '12345', url: 'https://ejemplo.com/mesa' }] },
      godparents: { enabled: true, list: [{ role: 'Padrinos de velación', names: 'Nombre Uno y Nombre Dos' }, { role: '', names: 'sin tipo' }] },
    },
  });
  assert.equal(ok.status, 200);
  cfg = await req('GET', '/api/config');
  assert.equal(cfg.data.sections.dressCode.text, 'Formal');
  assert.equal(cfg.data.sections.dressCode.swatch, true);
  assert.equal(cfg.data.sections.gifts.items[0].detail, '12345');
  assert.equal(cfg.data.sections.godparents.list.length, 1, 'descarta filas incompletas');

  // Desactivar conserva el contenido pero lo oculta
  await admin('PUT', '/api/admin/settings', { body: { dressCode: { enabled: false, text: 'Formal' } } });
  cfg = await req('GET', '/api/config');
  assert.equal(cfg.data.sections.dressCode, null);
  const s = await admin('GET', '/api/admin/settings');
  assert.equal(s.data.settings.dressCode.text, 'Formal');
});

// ─────────────── Auto-visita para que Render gratis no se duerma ───────────────
test('keep-alive: solo en producción y apagable con KEEP_ALIVE=false', () => {
  const base = { ADMIN_PASSWORD: 'una-contraseña-larga', TURSO_DATABASE_URL: 'libsql://x.turso.io', TURSO_AUTH_TOKEN: 't' };
  assert.equal(loadConfig({ ...base, NODE_ENV: 'development', RENDER_EXTERNAL_URL: 'https://x.onrender.com' }).keepAliveUrl, '');
  assert.equal(loadConfig({ ...base, NODE_ENV: 'production', RENDER_EXTERNAL_URL: 'https://x.onrender.com/' }).keepAliveUrl, 'https://x.onrender.com');
  assert.equal(loadConfig({ ...base, NODE_ENV: 'production', RENDER_EXTERNAL_URL: '', PUBLIC_URL: 'https://mi.dominio' }).keepAliveUrl, 'https://mi.dominio');
  assert.equal(loadConfig({ ...base, NODE_ENV: 'production', RENDER_EXTERNAL_URL: 'https://x.onrender.com', KEEP_ALIVE: 'false' }).keepAliveUrl, '');
});

test('keep-alive: visita /healthz periódicamente y tolera fallos', async () => {
  const { startKeepAlive } = await import('../server/lib/keepalive.js');
  const calls = [];
  let fail = true;
  const fakeFetch = async (url) => {
    calls.push(url);
    if (fail) {
      fail = false;
      throw new Error('dormido');
    }
    return { ok: true };
  };
  const quiet = { log() {}, warn() {} };
  const ka = startKeepAlive({ url: 'https://x.onrender.com/', intervalMs: 30, jitterMs: 0, fetchImpl: fakeFetch, logger: quiet });
  await new Promise((r) => setTimeout(r, 1200)); // el mínimo entre visitas es 1 s
  ka.stop();
  assert.ok(calls.length >= 1);
  assert.equal(calls[0], 'https://x.onrender.com/healthz');
  assert.equal(startKeepAlive({ url: '' }).ping, undefined, 'sin URL no hace nada');
});

// ─────────────── Mantener despierto: control desde el panel ───────────────
test('mantener despierta: apagado por defecto, manual, programado y se apaga tras la fiesta', async () => {
  const { keepAwakeStatus, DEFAULT_SETTINGS } = await import('../server/settings.js');
  const s = structuredClone(DEFAULT_SETTINGS);
  s.eventDate = '2026-12-26';
  const nov = Date.parse('2026-11-27T18:00:00Z');
  assert.equal(keepAwakeStatus(s, nov).active, false, 'apagado por defecto (ahorra horas)');

  s.keepAwake = { enabled: false, from: '2026-12-01', stopAfterEvent: true };
  assert.equal(keepAwakeStatus(s, nov).reason, 'waiting');
  assert.equal(keepAwakeStatus(s, Date.parse('2026-12-01T06:00:00Z')).active, true, 'se enciende a las 00:00 de México');
  assert.equal(keepAwakeStatus(s, Date.parse('2026-12-01T05:59:00Z')).active, false);

  s.keepAwake = { enabled: true, from: null, stopAfterEvent: true };
  assert.equal(keepAwakeStatus(s, nov).active, true);
  assert.equal(keepAwakeStatus(s, Date.parse('2027-01-02T08:00:00Z')).active, true, 'aún dentro de los 7 días');
  assert.equal(keepAwakeStatus(s, Date.parse('2027-01-03T08:00:00Z')).reason, 'afterEvent');
  s.keepAwake.stopAfterEvent = false;
  assert.equal(keepAwakeStatus(s, Date.parse('2027-02-01T00:00:00Z')).active, true);
});

test('mantener despierta: se guarda desde el panel con validación', async () => {
  const login = await req('POST', '/api/admin/login', { body: { password: PASSWORD } });
  adminCookie = login.headers.get('set-cookie').split(';')[0];
  const bad = await admin('PUT', '/api/admin/settings', { body: { keepAwake: { enabled: true, from: '2026-13-01' } } });
  assert.equal(bad.status, 400);
  const ok = await admin('PUT', '/api/admin/settings', { body: { keepAwake: { enabled: false, from: '2026-12-01', stopAfterEvent: true } } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.keepAwake.available, false, 'en pruebas/desarrollo no hay auto-visita');
  const stats = await admin('GET', '/api/admin/stats');
  assert.equal(stats.data.keepAwake.reason, 'waiting');
});

test('keep-alive: en pausa no visita y al encender sí', async () => {
  const { startKeepAlive } = await import('../server/lib/keepalive.js');
  let on = false;
  const calls = [];
  const ka = startKeepAlive({
    url: 'https://x.onrender.com',
    intervalMs: 10,
    jitterMs: 0,
    fetchImpl: async (u) => (calls.push(u), { ok: true }),
    logger: { log() {}, warn() {} },
    shouldPing: async () => on,
  });
  await new Promise((r) => setTimeout(r, 1150));
  assert.equal(calls.length, 0, 'en pausa no visita');
  on = true;
  await new Promise((r) => setTimeout(r, 1100));
  ka.stop();
  assert.ok(calls.length >= 1, 'encendido sí visita');
});

// ─────────────── Fotos de Ámbar y privacidad ───────────────
test('fotos de Ámbar: visibles por defecto, se pueden ocultar y no se indexan en buscadores', async () => {
  let cfg = await req('GET', '/api/config');
  assert.equal(cfg.data.memories, true);
  const img = await fetch(`${base}/assets/ambar/ambar-01_t.jpg`);
  assert.equal(img.status, 200);
  assert.match(img.headers.get('x-robots-tag'), /noindex/);
  const page = await req('GET', '/');
  assert.match(page.data, /<meta name="robots" content="noindex/);

  const login = await req('POST', '/api/admin/login', { body: { password: PASSWORD } });
  adminCookie = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await admin('PUT', '/api/admin/settings', { body: { memoriesEnabled: false } })).status, 200);
  cfg = await req('GET', '/api/config');
  assert.equal(cfg.data.memories, false);
  await admin('PUT', '/api/admin/settings', { body: { memoriesEnabled: true } });
});

test('las fotos publicadas de Ámbar no traen metadatos (EXIF/GPS)', () => {
  const dir = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', 'public', 'assets', 'ambar');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jpg'));
  assert.ok(files.length >= 8);
  for (const f of files) {
    const buf = fs.readFileSync(path.join(dir, f));
    assert.ok(!buf.includes(Buffer.from('Exif\0\0')), `${f} sin EXIF`);
  }
});
