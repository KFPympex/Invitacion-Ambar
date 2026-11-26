import fsp from 'node:fs/promises';
import path from 'node:path';
import { EVENT, deriveTimes } from '../settings.js';
import { TZ } from './time.js';
import { baseUrl } from '../routes/public.js';

const OG_IMAGE_VERSION = '2'; // súbelo al regenerar public/assets/og.jpg para que WhatsApp tome la nueva

const escapeAttr = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function longDate(isoStr) {
  const s = new Intl.DateTimeFormat('es-MX', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(
    new Date(isoStr),
  );
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Sirve index.html con los metadatos de vista previa completos:
 * dirección pública, imagen absoluta, fecha (tomada del panel) y, en los enlaces
 * personalizados, el nombre de la persona invitada.
 */
export function createIndexRenderer(ctx) {
  const file = path.join(ctx.cfg.root, 'public', 'index.html');
  let cached = null;

  return async function renderIndex(req, res) {
    const template = ctx.cfg.isProd && cached ? cached : (cached = await fsp.readFile(file, 'utf8'));
    const s = await ctx.settings.all();
    const times = deriveTimes(s);
    const base = baseUrl(ctx, req);

    let guest = null;
    const code = typeof req.query.i === 'string' ? req.query.i.trim().toUpperCase() : '';
    if (/^[A-Z0-9]{4,16}$/.test(code)) {
      guest = await ctx.db.get('SELECT code, name FROM guests WHERE code = ?', [code]);
    }

    const when = times.eventStart ? `${longDate(times.eventStart)} · 1:00 PM · ` : '';
    const title = guest ? `${guest.name}, estás invitado(a) a ${EVENT.title}` : `${EVENT.title} · ${EVENT.name}`;
    const description = guest
      ? `${EVENT.name} · ${EVENT.theme}. ${when}Tasquillo, Hidalgo.`
      : `${EVENT.theme}. ${when}Tasquillo, Hidalgo. ¡Te espero!`;

    const values = {
      OG_TITLE: title,
      OG_DESCRIPTION: description,
      OG_URL: `${base}/${guest ? `?i=${guest.code}` : ''}`,
      OG_IMAGE: `${base}/assets/og.jpg?v=${OG_IMAGE_VERSION}`,
    };
    const html = template.replace(/\{\{(OG_[A-Z_]+)\}\}/g, (m, key) => (key in values ? escapeAttr(values[key]) : m));
    res.set('Cache-Control', 'no-cache');
    res.type('html').send(html);
  };
}
