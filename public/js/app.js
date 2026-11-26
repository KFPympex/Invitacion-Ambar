import { $, $$, h, icon, toast, prefersReducedMotion, formatLongDate, formatTime, formatHHMM, splitDuration, pad } from './dom.js';
import { api } from './api.js';
import { computeState } from './state.js';
import { startSky } from './sky.js';
import { createMusic } from './music.js';
import { initRsvp } from './forms.js';
import { initSongs } from './songs.js';
import { initGallery } from './gallery.js';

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
startSky($('#sky'), { reducedMotion: prefersReducedMotion() });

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

// ───────── Música (sólo con interacción) ─────────
let music = null;
const musicBtn = $('#music-toggle');
musicBtn.addEventListener('click', async () => {
  music ||= createMusic(app.config?.musicUrl || '');
  try {
    const on = await music.toggle();
    musicBtn.setAttribute('aria-pressed', String(on));
    musicBtn.setAttribute('aria-label', on ? 'Silenciar música ambiental' : 'Activar música ambiental');
  } catch {
    toast('No fue posible reproducir la música en este dispositivo.');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && music?.playing) {
    music.pause();
    musicBtn.setAttribute('aria-pressed', 'false');
  }
});

// ───────── Portada: apertura del sobre ─────────
function openInvitation() {
  const body = document.body;
  if (!body.classList.contains('is-intro')) return;
  const quick = prefersReducedMotion();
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
            ? h('span', { class: 'chip' }, formatHHMM(item.time))
            : h('span', { class: 'chip chip--pending' }, icon('clock', 'icon icon--sm'), 'Horario por definir'),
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

function renderExtras(cfg) {
  const url = `${location.origin}/`;
  const ev = cfg.event;

  // Calendario
  if (ev.eventStart) {
    const fmt = (iso) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const details = [
      'Una noche bajo las estrellas.',
      'Ceremonia religiosa: 1:00 PM, Iglesia del Centro, Tasquillo, Hidalgo — https://maps.app.goo.gl/tWM6BHbTmWwa441ZA',
      'Recepción: Salón La Cueva, Tasquillo, Hidalgo — https://maps.app.goo.gl/pKqBsGm8ywGXU7qJ6',
      `Invitación: ${url}`,
    ].join('\n');
    const g = new URL('https://calendar.google.com/calendar/render');
    g.searchParams.set('action', 'TEMPLATE');
    g.searchParams.set('text', 'Mis XV Años — Ámbar Muñoz Lira');
    g.searchParams.set('dates', `${fmt(ev.eventStart)}/${fmt(ev.eventEnd)}`);
    g.searchParams.set('details', details);
    g.searchParams.set('location', 'Iglesia del Centro, Tasquillo, Hidalgo');
    g.searchParams.set('ctz', 'America/Mexico_City');
    $('#cal-google').href = g.toString();
    $('#calendar-actions').hidden = false;
    $('#calendar-text').textContent = `${formatLongDate(ev.eventStart)} · ${formatTime(ev.eventStart)}`;
  }

  // Compartir
  const msg = `✨🌙 Estás invitado(a) a celebrar los XV años de Ámbar Muñoz Lira — «Una noche bajo las estrellas».${
    ev.eventStart ? ` ${formatLongDate(ev.eventStart)}.` : ''
  }\nAbre la invitación aquí: ${url}`;
  $('#share-whatsapp').href = `https://wa.me/?text=${encodeURIComponent(msg)}`;
  if (navigator.share) {
    const btn = $('#share-native');
    btn.hidden = false;
    btn.onclick = () => navigator.share({ title: 'Mis XV Años · Ámbar Muñoz Lira', text: msg, url }).catch(() => {});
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
  if (state.phase === 'live' && Date.now() % 60000 < 1000) highlightTimeline('live');
}

let rsvp, gallery, songs;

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
  try {
    const cfg = await loadConfig();
    renderTexts(cfg);
    renderTimeline(cfg);
    renderFaq(cfg);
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
