import crypto from 'node:crypto';
import { zonedToUtc, isValidDate, isValidTime, addDays, iso } from './lib/time.js';
import { HttpError, cleanText } from './lib/validate.js';

/** Datos confirmados del evento (no editables desde el panel). */
export const EVENT = {
  name: 'Ámbar Azul Muñoz Lira',
  title: 'Mis XV Años',
  theme: 'Una noche bajo las estrellas',
  parents: ['Lizbeth Lira Lugo', 'Josué Muñoz Fuentes'],
};

export const VENUES = [
  {
    id: 'ceremonia',
    kind: 'Ceremonia religiosa',
    place: 'Parroquia de San Bernardino de Siena',
    location: 'Tasquillo, Hidalgo',
    time: '13:00',
    mapsUrl: 'https://maps.app.goo.gl/tWM6BHbTmWwa441ZA',
  },
  {
    id: 'recepcion',
    kind: 'Recepción',
    place: 'Salón La Cueva',
    location: 'Tasquillo, Hidalgo',
    time: null,
    mapsUrl: 'https://maps.app.goo.gl/pKqBsGm8ywGXU7qJ6',
  },
];

const tid = () => crypto.randomBytes(4).toString('hex');

/** Valores iniciales. La fecha NO se inventa: queda pendiente hasta configurarla en el panel. */
export const DEFAULT_SETTINGS = {
  eventDate: null, // 'YYYY-MM-DD' (hora del centro de México)
  startTime: '13:00', // hora de la ceremonia religiosa (confirmada)
  endDate: null,
  endTime: null,
  unlockMode: 'eventDay', // 'eventDay' (00:00 del día del evento) | 'eventStart'
  maxCompanionsDefault: 2,
  rsvpEnabled: true,
  rsvpDeadline: null,
  uploadsEnabled: true,
  memoriesEnabled: true, // galería «Así llega Ámbar a sus XV»
  songsMode: 'open', // 'open' (desde ya hasta el fin) | 'eventDay' (solo el día del evento) | 'closed'
  // Secciones opcionales: vacías y desactivadas hasta que la familia las llene en el panel
  dressCode: { enabled: false, text: '', swatch: false },
  gifts: { enabled: false, title: 'Mesa de regalos', text: '', items: [] }, // items: { label, detail, url }
  godparents: { enabled: false, list: [] }, // list: { role, names }
  // Mantener despierto el servidor en Render gratis (gasta horas gratuitas). Apagado hasta repartir invitaciones.
  keepAwake: { enabled: false, from: null, stopAfterEvent: true },
  timeline: [
    { id: 't1', time: '13:00', title: 'Ceremonia religiosa', detail: 'Parroquia de San Bernardino de Siena, Tasquillo, Hidalgo' },
    { id: 't2', time: null, title: 'Recepción', detail: 'Salón La Cueva, Tasquillo, Hidalgo' },
    { id: 't3', time: null, title: 'Entrada de la quinceañera', detail: '' },
    { id: 't4', time: null, title: 'Vals', detail: '' },
    { id: 't5', time: null, title: 'Brindis', detail: '' },
    { id: 't6', time: null, title: 'Cena', detail: '' },
    { id: 't7', time: null, title: 'Baile y celebración', detail: '' },
  ],
  faq: [
    {
      q: '¿A qué hora comienza la celebración?',
      a: 'La ceremonia religiosa es a la 1:00 PM en la Parroquia de San Bernardino de Siena de Tasquillo, Hidalgo. Después nos trasladaremos a la recepción en el Salón La Cueva.',
    },
    {
      q: '¿Cómo confirmo mi asistencia?',
      a: 'En la sección «Confirma tu asistencia» de esta invitación. Si recibiste un enlace personal, ya incluye tus lugares asignados.',
    },
    {
      q: '¿Puedo compartir fotografías del evento?',
      a: 'Sí. El día del evento se desbloqueará la galería para que subas tus fotos desde el celular. Se publican después de una revisión.',
    },
    {
      q: '¿Puedo pedir una canción?',
      a: 'Claro, en la sección «¡Sugiere una canción para esta noche!». Todas las sugerencias le llegan al DJ.',
    },
  ],
  welcomePhrase: 'Hay noches que se quedan para siempre en el corazón. Me encantaría que esta fuera una de ellas.',
  invitationMessage:
    'Con la bendición de Dios y el amor de mis papás, tengo el honor de invitarte a celebrar conmigo una noche muy especial: mis quince años.',
  thanksMessage:
    'Gracias por acompañarme en esta noche bajo las estrellas. Cada abrazo, cada baile y cada sonrisa ahora brilla entre mis recuerdos más bonitos.',
  musicUrl: '',
};

/**
 * Configuración editable. Se guarda en la base de datos y se mantiene en memoria
 * (una sola instancia del servidor) para no consultar la nube en cada visita.
 */
export function createSettingsStore(db) {
  const PUT = 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value';
  let cache = null;

  async function load() {
    const out = structuredClone(DEFAULT_SETTINGS);
    for (const row of await db.all('SELECT key, value FROM settings')) {
      if (row.key in DEFAULT_SETTINGS) {
        try {
          out[row.key] = JSON.parse(row.value);
        } catch {
          /* valor corrupto: se conserva el predeterminado */
        }
      }
    }
    cache = out;
    return out;
  }

  return {
    async all() {
      return structuredClone(cache || (await load()));
    },
    async update(patch) {
      await db.transaction(async (t) => {
        for (const [k, v] of Object.entries(patch)) await t.run(PUT, [k, JSON.stringify(v)]);
      });
      return structuredClone(await load());
    },
  };
}

/** Calcula los instantes UTC del evento a partir de la configuración en hora local de México. */
export function deriveTimes(s) {
  if (!s.eventDate) {
    return { eventStart: null, eventEnd: null, galleryUnlockAt: null, dayStart: null, endEstimated: true };
  }
  const start = zonedToUtc(s.eventDate, s.startTime);
  const dayStart = zonedToUtc(s.eventDate, '00:00');
  let end = s.endDate && s.endTime ? zonedToUtc(s.endDate, s.endTime) : null;
  const endEstimated = !end || end <= start;
  if (endEstimated) end = start + 12 * 3600e3;
  const unlock = s.unlockMode === 'eventStart' ? start : dayStart;
  return {
    eventStart: iso(start),
    eventEnd: iso(end),
    galleryUnlockAt: iso(unlock),
    dayStart: iso(dayStart),
    endEstimated,
  };
}

/** Horarios del programa: las horas anteriores a la ceremonia se interpretan como del día siguiente. */
export function timelineWithInstants(s) {
  return s.timeline.map((item) => {
    let at = null;
    if (s.eventDate && item.time) {
      const date = item.time < s.startTime ? addDays(s.eventDate, 1) : s.eventDate;
      at = iso(zonedToUtc(date, item.time));
    }
    return { ...item, at };
  });
}

/**
 * ¿Se aceptan sugerencias musicales? Nunca después del evento.
 *  open     → desde ya hasta que termine la fiesta
 *  eventDay → desde las 00:00 del día del evento hasta que termine
 *  closed   → cerradas por la administración
 */
export function songsStatus(s, state) {
  if (state.phase === 'after') return { open: false, reason: 'ended' };
  if (s.songsMode === 'closed') return { open: false, reason: 'closed' };
  if (s.songsMode === 'eventDay' && !['today', 'live'].includes(state.phase)) return { open: false, reason: 'notYet' };
  return { open: true, reason: null };
}

/** Secciones opcionales que se muestran: solo si están activadas y tienen contenido. */
export function publicSections(s) {
  const d = s.dressCode || {};
  const g = s.gifts || {};
  const gp = s.godparents || {};
  return {
    dressCode: d.enabled && d.text ? { text: d.text, swatch: !!d.swatch } : null,
    gifts: g.enabled && (g.text || g.items?.length) ? { title: g.title || 'Mesa de regalos', text: g.text, items: g.items || [] } : null,
    godparents: gp.enabled && gp.list?.length ? { list: gp.list } : null,
  };
}

/**
 * ¿Debe el servidor mantenerse despierto ahora?
 *  - Encendido a mano, o automáticamente desde la fecha «from» (00:00, hora de México).
 *  - Si stopAfterEvent, se apaga solo 7 días después de que termina la fiesta.
 */
export function keepAwakeStatus(s, now) {
  const k = s.keepAwake || {};
  const times = deriveTimes(s);
  const fromMs = k.from ? zonedToUtc(k.from, '00:00') : null;
  const stopMs = k.stopAfterEvent && times.eventEnd ? Date.parse(times.eventEnd) + 7 * 86400e3 : null;
  if (stopMs && now >= stopMs) return { active: false, reason: 'afterEvent', fromMs, stopMs };
  if (k.enabled) return { active: true, reason: 'manual', fromMs, stopMs };
  if (fromMs && now >= fromMs) return { active: true, reason: 'scheduled', fromMs, stopMs };
  return { active: false, reason: fromMs ? 'waiting' : 'off', fromMs, stopMs };
}

export function rsvpDeadlineMs(s) {
  return s.rsvpDeadline ? zonedToUtc(s.rsvpDeadline, '23:59') + 59_999 : null;
}

const bool = (v, label) => {
  if (typeof v !== 'boolean') throw new HttpError(400, `${label}: valor inválido.`);
  return v;
};
const text = (v, label, max, multiline = false) => {
  const out = cleanText(v ?? '', { max, multiline });
  if (out === null) throw new HttpError(400, `${label}: máximo ${max} caracteres.`);
  return out;
};
const dateOrNull = (v, label) => {
  if (v === null || v === '') return null;
  if (!isValidDate(v)) throw new HttpError(400, `${label}: fecha inválida.`);
  return v;
};
const timeOrNull = (v, label) => {
  if (v === null || v === '') return null;
  if (!isValidTime(v)) throw new HttpError(400, `${label}: hora inválida.`);
  return v;
};

/** Valida un cambio parcial de configuración enviado desde el panel. */
export function validateSettingsPatch(body) {
  if (!body || typeof body !== 'object') throw new HttpError(400, 'Datos inválidos.');
  const p = {};
  if ('eventDate' in body) p.eventDate = dateOrNull(body.eventDate, 'Fecha del evento');
  if ('startTime' in body) {
    p.startTime = timeOrNull(body.startTime, 'Hora de inicio');
    if (!p.startTime) throw new HttpError(400, 'La hora de inicio es obligatoria.');
  }
  if ('endDate' in body) p.endDate = dateOrNull(body.endDate, 'Fecha de cierre');
  if ('endTime' in body) p.endTime = timeOrNull(body.endTime, 'Hora de cierre');
  if ('unlockMode' in body) {
    if (!['eventDay', 'eventStart'].includes(body.unlockMode)) throw new HttpError(400, 'Modo de desbloqueo inválido.');
    p.unlockMode = body.unlockMode;
  }
  if ('maxCompanionsDefault' in body) {
    const n = body.maxCompanionsDefault;
    if (!Number.isInteger(n) || n < 0 || n > 10) throw new HttpError(400, 'Acompañantes: número entre 0 y 10.');
    p.maxCompanionsDefault = n;
  }
  if ('rsvpEnabled' in body) p.rsvpEnabled = bool(body.rsvpEnabled, 'Confirmaciones');
  if ('uploadsEnabled' in body) p.uploadsEnabled = bool(body.uploadsEnabled, 'Subida de fotos');
  if ('memoriesEnabled' in body) p.memoriesEnabled = bool(body.memoriesEnabled, 'Fotos de Ámbar');
  if ('dressCode' in body) {
    const d = body.dressCode || {};
    p.dressCode = {
      enabled: bool(d.enabled, 'Vestimenta'),
      text: text(d.text, 'Código de vestimenta', 500, true),
      swatch: d.swatch === undefined ? false : bool(d.swatch, 'Muestra de color'),
    };
  }
  if ('gifts' in body) {
    const g = body.gifts || {};
    if (!Array.isArray(g.items) || g.items.length > 8) throw new HttpError(400, 'Regalos: máximo 8 opciones.');
    p.gifts = {
      enabled: bool(g.enabled, 'Regalos'),
      title: text(g.title, 'Título de regalos', 60) || 'Mesa de regalos',
      text: text(g.text, 'Mensaje de regalos', 500, true),
      items: g.items
        .map((it, i) => {
          const url = text(it?.url, `Enlace ${i + 1}`, 300);
          if (url && !/^https:\/\/[^\s"'<>]+$/i.test(url)) throw new HttpError(400, `Regalos, opción ${i + 1}: el enlace debe empezar con https://`);
          return { label: text(it?.label, `Opción ${i + 1}`, 60), detail: text(it?.detail, `Detalle ${i + 1}`, 160), url };
        })
        .filter((it) => it.label),
    };
  }
  if ('godparents' in body) {
    const gp = body.godparents || {};
    if (!Array.isArray(gp.list) || gp.list.length > 30) throw new HttpError(400, 'Padrinos: máximo 30.');
    p.godparents = {
      enabled: bool(gp.enabled, 'Padrinos'),
      list: gp.list
        .map((it, i) => ({ role: text(it?.role, `Padrinos ${i + 1}`, 60), names: text(it?.names, `Nombres ${i + 1}`, 160) }))
        .filter((it) => it.role && it.names),
    };
  }
  if ('keepAwake' in body) {
    const k = body.keepAwake || {};
    p.keepAwake = {
      enabled: bool(k.enabled, 'Mantener despierta'),
      from: dateOrNull(k.from ?? null, 'Activar a partir de'),
      stopAfterEvent: k.stopAfterEvent === undefined ? true : bool(k.stopAfterEvent, 'Apagar después del evento'),
    };
  }
  if ('songsMode' in body) {
    if (!['open', 'eventDay', 'closed'].includes(body.songsMode)) throw new HttpError(400, 'Modo de canciones inválido.');
    p.songsMode = body.songsMode;
  }
  if ('rsvpDeadline' in body) p.rsvpDeadline = dateOrNull(body.rsvpDeadline, 'Fecha límite');
  if ('welcomePhrase' in body) p.welcomePhrase = text(body.welcomePhrase, 'Frase de bienvenida', 240);
  if ('invitationMessage' in body) p.invitationMessage = text(body.invitationMessage, 'Mensaje de invitación', 600, true);
  if ('thanksMessage' in body) p.thanksMessage = text(body.thanksMessage, 'Mensaje de agradecimiento', 600, true);
  if ('musicUrl' in body) {
    const u = text(body.musicUrl, 'Música', 300);
    if (u && !/^\/audio\/[\w.-]+\.(mp3|m4a|ogg)$/i.test(u) && !/^https:\/\/[^\s"'<>]+$/i.test(u)) {
      throw new HttpError(400, 'Música: usa una ruta /audio/archivo.mp3 o una URL https.');
    }
    p.musicUrl = u;
  }
  if ('timeline' in body) {
    if (!Array.isArray(body.timeline) || body.timeline.length > 20) throw new HttpError(400, 'Programa inválido.');
    p.timeline = body.timeline.map((it, i) => {
      const title = text(it?.title, `Actividad ${i + 1}`, 80);
      if (!title) throw new HttpError(400, `Actividad ${i + 1}: el nombre es obligatorio.`);
      return {
        id: typeof it.id === 'string' && /^[\w-]{1,20}$/.test(it.id) ? it.id : tid(),
        time: timeOrNull(it.time ?? null, `Actividad ${i + 1}`),
        title,
        detail: text(it.detail, `Detalle ${i + 1}`, 160),
      };
    });
  }
  if ('faq' in body) {
    if (!Array.isArray(body.faq) || body.faq.length > 20) throw new HttpError(400, 'Preguntas frecuentes inválidas.');
    p.faq = body.faq
      .map((it, i) => ({ q: text(it?.q, `Pregunta ${i + 1}`, 160), a: text(it?.a, `Respuesta ${i + 1}`, 600, true) }))
      .filter((it) => it.q && it.a);
  }
  return p;
}
