import { $, $$, h, icon, toast, store, TZ, prefersReducedMotion, formatLongDate, formatTime, formatHHMM, splitDuration, pad } from './dom.js';
import { api } from './api.js';
import { computeState } from './state.js';
import { startSky } from './sky.js';
import { createMusic } from './music.js';
import { initRsvp } from './forms.js';
import { initSongs } from './songs.js';
import { initGallery } from './gallery.js';
import { starBurst } from './fx.js';
import { initMemories } from './memories.js';

document.documentElement.classList.add('js');

const params = new URLSearchParams(location.search);
const app = {
  config: null,
  offset: 0, // diferencia entre el reloj del servidor y el del dispositivo
  phase: null,
  unlocked: null,
  now() {
    return Date.now() + this.offset;
  },
  simQuery() {
    const sim = params.get('sim');
    return sim ? `?sim=${encodeURIComponent(sim)}` : '';
  },
};

// ───────── Cielo y animaciones de entrada ─────────
const sky = startSky($('#sky'), { reducedMotion: prefersReducedMotion() });

// Detalle escondido: al tocar el monograma de la portada caen estrellas fugaces
$('#hero-monogram')?.addEventListener('click', (e) => {
  starBurst(e.currentTarget, { count: 16, spread: 120 });
  sky?.shootingStar();
});

// ───────── Fase lunar: la luna se llena conforme se acerca la noche ─────────
const LUNAR_DAYS = 29.5;
let lastIllum = null;
function moonPath(k) {
  // k = fracción iluminada (0 → luna nueva, 1 → luna llena), creciente iluminada a la derecha
  const r = 44, cx = 50, cy = 50;
  if (k >= 0.995) return `M${cx},${cy - r} A${r},${r} 0 1,1 ${cx},${cy + r} A${r},${r} 0 1,1 ${cx},${cy - r} Z`;
  const rx = Math.abs(1 - 2 * k) * r;
  return `M${cx},${cy - r} A${r},${r} 0 0,1 ${cx},${cy + r} A${rx.toFixed(2)},${r} 0 0,${k < 0.5 ? 0 : 1} ${cx},${cy - r} Z`;
}
function updateMoonPhase(state) {
  const days = state.msToStart / 86400e3;
  const k = state.phase === 'today' ? 1 : Math.min(0.97, Math.max(0.14, 1 - days / LUNAR_DAYS));
  const rounded = Math.round(k * 100) / 100;
  if (rounded === lastIllum) return;
  lastIllum = rounded;
  $('#moonphase-lit').setAttribute('d', moonPath(rounded));
  $('#moonphase-caption').textContent =
    state.phase === 'today'
      ? 'La luna está llena: hoy es la noche.'
      : days > LUNAR_DAYS
        ? 'Cada noche la luna crecerá un poco más, hasta llenarse el gran día.'
        : 'La luna se va llenando: estará completa la noche de la fiesta.';
}

const revealer =
  'IntersectionObserver' in window
    ? new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            if (e.isIntersecting) {
              e.target.classList.add('is-visible');
              revealer.unobserve(e.target);
            }
          }
        },
        { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
      )
    : null;
function observeReveals() {
  $$('.reveal:not(.is-visible)').forEach((el) => (revealer ? revealer.observe(el) : el.classList.add('is-visible')));
}

// ───────── Música ─────────
// Empieza al tocar «Abrir invitación» (esa interacción permite el audio en los navegadores).
// Si la persona la silencia, se recuerda su preferencia para la próxima visita.
const MUTE_KEY = 'xv_music_muted';
let music = null;
let pausedByHiding = false;
const musicBtn = $('#music-toggle');

function syncMusicButton(on) {
  musicBtn.setAttribute('aria-pressed', String(on));
  musicBtn.setAttribute('aria-label', on ? 'Silenciar música' : 'Activar música');
}

async function setMusic(on, { quiet = false } = {}) {
  music ||= createMusic(app.config?.musicUrl || '');
  try {
    if (on) await music.play();
    else music.pause();
    syncMusicButton(music.playing);
  } catch {
    syncMusicButton(false);
    if (!quiet) toast('No fue posible reproducir la música en este dispositivo.');
  }
}

musicBtn.addEventListener('click', () => {
  const turnOn = !music?.playing;
  store.set(MUTE_KEY, !turnOn);
  setMusic(turnOn);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && music?.playing) {
    pausedByHiding = true;
    music.pause();
    syncMusicButton(false);
  } else if (!document.hidden && pausedByHiding) {
    pausedByHiding = false;
    setMusic(true, { quiet: true }); // continúa al regresar a la pestaña
  }
});

// ───────── Portada: apertura del sobre ─────────
function openInvitation() {
  const body = document.body;
  if (!body.classList.contains('is-intro')) return;
  const quick = prefersReducedMotion();
  if (!store.get(MUTE_KEY, false)) setMusic(true, { quiet: true });
  body.classList.add('is-opening');
  setTimeout(() => body.classList.add('is-leaving'), quick ? 0 : 1900);
  setTimeout(
    () => {
      body.classList.remove('is-intro', 'is-opening');
      observeReveals();
      if (location.hash && location.hash.length > 1) $(location.hash)?.scrollIntoView();
      else $('#contenido').focus({ preventScroll: true });
    },
    quick ? 50 : 2300,
  );
  setTimeout(() => {
    $('#intro').hidden = true;
    body.classList.remove('is-leaving');
  }, quick ? 100 : 3300);
}
$('#open-invitation').addEventListener('click', openInvitation);

// ───────── Navegación ─────────
$('#back-top').addEventListener('click', () => {
  window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  $('#contenido').focus({ preventScroll: true });
});
const dockLinks = $$('.dock__link');
if ('IntersectionObserver' in window) {
  const spy = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        dockLinks.forEach((a) => a.classList.toggle('is-active', a.getAttribute('href') === `#${e.target.id}`));
      }
    },
    { rootMargin: '-45% 0px -50% 0px' },
  );
  ['inicio', 'lugares', 'programa', 'confirmar', 'canciones', 'galeria'].forEach((id) => spy.observe($(`#${id}`)));
}

// ───────── Render de contenido configurable ─────────
function renderTexts(cfg) {
  for (const el of $$('[data-text]')) {
    const v = cfg.texts[el.dataset.text];
    if (v) el.textContent = v;
  }
  const ev = cfg.event;
  const dateText = ev.eventStart ? formatLongDate(ev.eventStart) : '';
  $('#hero-date').textContent = dateText || 'Fecha por anunciar';

  // Fecha protagonista: SÁBADO | 26 | DICIEMBRE · 2026 · 1:00 PM
  const block = $('#date-block');
  if (ev.eventStart) {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('es-MX', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
        .formatToParts(new Date(ev.eventStart))
        .map((p) => [p.type, p.value]),
    );
    $('#date-weekday').textContent = parts.weekday;
    $('#date-day').textContent = parts.day;
    $('#date-month').textContent = parts.month;
    $('#date-year').textContent = `${parts.year} · ${formatTime(ev.eventStart)}`;
    block.setAttribute('aria-label', `${dateText}, ${formatTime(ev.eventStart)}`);
    block.hidden = false;
    $('#hero-date').hidden = true;
  } else {
    block.hidden = true;
    $('#hero-date').hidden = false;
  }
  $$('[data-bind="eventDateLong"]').forEach((el) => (el.textContent = dateText));
  $('#countdown-date').textContent = ev.eventStart ? `${dateText} · ${formatTime(ev.eventStart)}` : '';

  const reception = cfg.timeline.find((t) => /recepci/i.test(t.title));
  $('[data-bind="receptionTime"]').textContent = reception?.time ? formatHHMM(reception.time) : 'Horario por confirmar';

  if (cfg.guest) {
    const g = $('#hero-guest');
    g.replaceChildren(
      'Esta invitación es para ',
      h('strong', {}, cfg.guest.name),
      ` · ${cfg.guest.seats} lugar${cfg.guest.seats > 1 ? 'es' : ''} reservado${cfg.guest.seats > 1 ? 's' : ''}`,
    );
    g.hidden = false;
  }
}

function renderTimeline(cfg) {
  const list = $('#timeline');
  list.replaceChildren(
    ...cfg.timeline.map((item, i) =>
      h(
        'li',
        { class: 'timeline__item reveal', dataset: { at: item.at || '' } },
        h('span', { class: 'timeline__dot' }, icon(i === 0 ? 'church' : i === cfg.timeline.length - 1 ? 'music' : 'sparkle')),
        h(
          'div',
          { class: 'timeline__card' },
          item.time
            ? h('p', { class: 'timeline__time' }, formatHHMM(item.time))
            : h('p', { class: 'timeline__time timeline__time--pending' }, 'Horario por definir'),
          h('h3', { class: 'timeline__title' }, item.title),
          item.detail ? h('p', { class: 'timeline__detail' }, item.detail) : null,
        ),
      ),
    ),
  );
}

/** Resalta la actividad en curso durante el evento. */
function highlightTimeline(phase) {
  const items = $$('.timeline__item');
  items.forEach((li) => {
    li.classList.remove('is-now', 'is-past');
    li.querySelector('.chip--now')?.remove();
  });
  if (phase !== 'live') return;
  const now = app.now();
  const timed = items.filter((li) => li.dataset.at).map((li) => ({ li, at: Date.parse(li.dataset.at) }));
  const current = timed.filter((t) => t.at <= now).pop();
  if (!current) return;
  timed.forEach((t) => t.at < current.at && t.li.classList.add('is-past'));
  current.li.classList.add('is-now');
  current.li.querySelector('.timeline__card').prepend(h('span', { class: 'chip chip--now' }, 'Ahora'));
}

function renderFaq(cfg) {
  const wrap = $('#faq');
  wrap.replaceChildren(
    ...cfg.faq.map((f) => h('details', { class: 'faq__item' }, h('summary', {}, f.q), h('p', {}, f.a))),
  );
  $('#faq-wrap').hidden = cfg.faq.length === 0;
}

/** Vestimenta, regalos y padrinos: solo aparecen si están activados en el panel. */
function renderSections(cfg) {
  const sec = cfg.sections || {};

  const gp = sec.godparents;
  $('#padrinos').hidden = !gp;
  $('#godparents-list').replaceChildren(
    ...(gp?.list || []).map((p) =>
      h('li', { class: 'godparent' }, h('span', { class: 'godparent__role' }, p.role), h('span', { class: 'godparent__names' }, p.names)),
    ),
  );

  const dress = sec.dressCode;
  const gifts = sec.gifts;
  $('#informacion').hidden = !dress && !gifts;
  $('#dress-card').hidden = !dress;
  $('#dress-text').textContent = dress?.text || '';
  $('#dress-swatch').hidden = !dress?.swatch;

  $('#gifts-card').hidden = !gifts;
  if (gifts) {
    $('#gifts-title').textContent = gifts.title;
    $('#gifts-text').textContent = gifts.text || '';
    $('#gifts-text').hidden = !gifts.text;
    $('#gifts-items').replaceChildren(
      ...gifts.items.map((it) =>
        h(
          'li',
          { class: 'gift' },
          h('span', { class: 'gift__label' }, it.label),
          it.detail
            ? h(
                'span',
                { class: 'gift__detail' },
                h('span', {}, it.detail),
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'icon-btn gift__copy',
                    'aria-label': `Copiar: ${it.detail}`,
                    onclick: async () => {
                      try {
                        await navigator.clipboard.writeText(it.detail);
                        toast('Copiado ✦');
                      } catch {
                        prompt('Copia el dato:', it.detail);
                      }
                    },
                  },
                  icon('copy'),
                ),
              )
            : null,
          it.url
            ? h('a', { class: 'btn btn--ghost btn--sm', href: it.url, target: '_blank', rel: 'noopener noreferrer' }, icon('link'), 'Ver')
            : null,
        ),
      ),
    );
  }
}

function renderExtras(cfg) {
  const url = `${location.origin}/`;
  const ev = cfg.event;

  // Calendario
  if (ev.eventStart) {
    const fmt = (iso) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const details = [
      'Una noche bajo las estrellas.',
      'Ceremonia religiosa: 1:00 PM, Parroquia de San Bernardino de Siena, Tasquillo, Hidalgo — https://maps.app.goo.gl/tWM6BHbTmWwa441ZA',
      'Recepción: Salón La Cueva, Tasquillo, Hidalgo — https://maps.app.goo.gl/pKqBsGm8ywGXU7qJ6',
      `Invitación: ${url}`,
    ].join('\n');
    const g = new URL('https://calendar.google.com/calendar/render');
    g.searchParams.set('action', 'TEMPLATE');
    g.searchParams.set('text', 'Mis XV Años — Ámbar Azul Muñoz Lira');
    g.searchParams.set('dates', `${fmt(ev.eventStart)}/${fmt(ev.eventEnd)}`);
    g.searchParams.set('details', details);
    g.searchParams.set('location', 'Parroquia de San Bernardino de Siena, Tasquillo, Hidalgo');
    g.searchParams.set('ctz', 'America/Mexico_City');
    $('#cal-google').href = g.toString();
    $('#calendar-actions').hidden = false;
    $('#calendar-text').textContent = `${formatLongDate(ev.eventStart)} · ${formatTime(ev.eventStart)}`;
  }

  // Compartir
  const msg = `✨🌙 Estás invitado(a) a celebrar los XV años de Ámbar Azul Muñoz Lira — «Una noche bajo las estrellas».${
    ev.eventStart ? ` ${formatLongDate(ev.eventStart)}.` : ''
  }\nAbre la invitación aquí: ${url}`;
  $('#share-whatsapp').href = `https://wa.me/?text=${encodeURIComponent(msg)}`;
  if (navigator.share) {
    const btn = $('#share-native');
    btn.hidden = false;
    btn.onclick = () => navigator.share({ title: 'Mis XV Años · Ámbar Azul Muñoz Lira', text: msg, url }).catch(() => {});
  }
  $('#copy-link').onclick = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast('Enlace copiado ✦');
    } catch {
      prompt('Copia el enlace de la invitación:', url);
    }
  };
}

// ───────── Fases del evento ─────────
function applyPhase(state) {
  document.body.dataset.phase = state.phase;
  for (const el of $$('[data-phases]')) el.hidden = !el.dataset.phases.split(' ').includes(state.phase);
  songs.apply(app.config);
  highlightTimeline(state.phase);
  gallery.apply(app.config, state);
  observeReveals();
}

let lastValues = {};
function tick() {
  const state = computeState(app.config.event, app.now());
  if (state.phase !== app.phase || state.galleryUnlocked !== app.unlocked) {
    const first = app.phase === null;
    app.phase = state.phase;
    app.unlocked = state.galleryUnlocked;
    if (first) applyPhase(state);
    else refreshConfig(); // el servidor recalcula permisos (RSVP, subida de fotos…)
  }
  if (state.phase === 'before' || state.phase === 'today') {
    const t = splitDuration(state.msToStart);
    for (const unit of ['d', 'h', 'm', 's']) {
      const val = unit === 'd' ? String(t.d).padStart(2, '0') : pad(t[unit]);
      if (lastValues[unit] !== val) {
        const el = $(`.timer__num[data-unit="${unit}"]`);
        el.textContent = val;
        if (lastValues[unit] !== undefined && !prefersReducedMotion()) {
          el.classList.remove('tick');
          void el.offsetWidth;
          el.classList.add('tick');
        }
        lastValues[unit] = val;
      }
    }
  }
  gallery.tick(state);
  if (state.phase === 'before' || state.phase === 'today') updateMoonPhase(state);
  if (state.phase === 'live' && Date.now() % 60000 < 1000) highlightTimeline('live');
}

let rsvp, gallery, songs, memories;

async function loadConfig() {
  const qs = new URLSearchParams();
  if (params.get('i')) qs.set('i', params.get('i'));
  if (params.get('sim')) qs.set('sim', params.get('sim'));
  const t0 = Date.now();
  const cfg = await api(`/api/config${qs.toString() ? `?${qs}` : ''}`);
  const latency = (Date.now() - t0) / 2;
  app.offset = cfg.serverNow + latency - Date.now();
  app.config = cfg;
  return cfg;
}

async function refreshConfig() {
  try {
    const cfg = await loadConfig();
    renderTexts(cfg);
    renderTimeline(cfg);
    renderFaq(cfg);
    renderSections(cfg);
    memories.apply(cfg);
    renderExtras(cfg);
    rsvp.apply(cfg);
    const state = computeState(cfg.event, app.now());
    app.phase = state.phase;
    app.unlocked = state.galleryUnlocked;
    applyPhase(state);
  } catch {
    /* se reintentará en el siguiente cambio */
  }
}

async function init() {
  rsvp = initRsvp(app);
  gallery = initGallery(app);
  songs = initSongs();
  memories = initMemories();
  try {
    const cfg = await loadConfig();
    renderTexts(cfg);
    renderTimeline(cfg);
    renderFaq(cfg);
    renderSections(cfg);
    memories.apply(cfg);
    renderExtras(cfg);
    rsvp.apply(cfg);
    if (cfg.simulated) {
      const b = $('#sim-banner');
      b.textContent = `Vista previa del administrador · simulando: ${{ before: 'antes del evento', today: 'día del evento', live: 'evento en curso', after: 'después del evento' }[cfg.simulated]}`;
      b.hidden = false;
      document.body.classList.add('has-sim');
    }
    tick();
    setInterval(tick, 1000);
    // Mantener sincronizada la configuración (por si el administrador cambia la fecha)
    setInterval(() => !document.hidden && refreshConfig(), 5 * 60_000);
  } catch (err) {
    document.body.dataset.phase = 'pending';
    toast(err.message || 'No se pudo cargar la información del evento.', 6000);
  }
  observeReveals();
}

init();
