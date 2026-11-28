import { $, $$, h } from '/js/dom.js';
import { api } from '/js/api.js';

const PHASE_LABEL = {
  pending: 'Fecha sin configurar',
  before: 'Antes del evento',
  today: 'Día del evento (antes de la ceremonia)',
  live: 'Evento en curso',
  after: 'Evento finalizado',
};
const fmtDateTime = (iso) =>
  iso
    ? new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'full', timeStyle: 'short' }).format(new Date(iso))
    : '—';
const fmtShort = (iso) =>
  iso
    ? new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso))
    : '';

let toastTimer;
function toast(msg, error = false) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.toggle('is-error', error);
  el.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-visible'), 3200);
}

async function call(path, opts) {
  try {
    return await api(path, opts);
  } catch (err) {
    if (err.status === 401) {
      showLogin();
      throw err;
    }
    toast(err.message, true);
    throw err;
  }
}

// ═════════ Sesión ═════════
function showLogin() {
  $('#app-view').hidden = true;
  $('#login-view').hidden = false;
  $('#login-password').focus();
}
function showApp() {
  $('#login-view').hidden = true;
  $('#app-view').hidden = false;
  openTab(location.hash.slice(1) || 'resumen');
}

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#login-error');
  err.textContent = '';
  const btn = e.target.querySelector('button');
  btn.disabled = true;
  try {
    await api('/api/admin/login', { method: 'POST', body: { password: $('#login-password').value } });
    $('#login-password').value = '';
    showApp();
  } catch (ex) {
    err.textContent = ex.message;
  } finally {
    btn.disabled = false;
  }
});

$('#logout').addEventListener('click', async () => {
  await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
  showLogin();
});

// ═════════ Pestañas ═════════
const loaders = {};
function openTab(name) {
  if (!loaders[name]) name = 'resumen';
  $$('.tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === name)));
  $$('.tabpanel').forEach((p) => (p.hidden = p.id !== `tab-${name}`));
  history.replaceState(null, '', `#${name}`);
  loaders[name]();
}
$$('.tab').forEach((t) => t.addEventListener('click', () => openTab(t.dataset.tab)));

// ═════════ Estado del servidor (Render gratis) ═════════
const fmtDay = (ms) => new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'long' }).format(new Date(ms));
function describeKeepAwake(k) {
  if (!k) return { text: '', on: false };
  if (!k.available) return { text: 'Solo funciona en la invitación publicada en Render (en tu computadora no aplica).', on: false };
  if (k.active) {
    const until = k.stopMs ? ` hasta el ${fmtDay(k.stopMs)}` : '';
    return { text: `Encendido: el servidor no se dormirá${until}. Abrirá sin esperas.`, on: true };
  }
  if (k.reason === 'waiting') return { text: `En pausa: se encenderá solo el ${fmtDay(k.fromMs)} (con la primera visita de ese día).`, on: false };
  if (k.reason === 'afterEvent') return { text: 'En pausa: ya pasaron 7 días de la fiesta. El servidor se duerme sin visitas.', on: false };
  return { text: 'En pausa: si nadie entra en 15 min, el servidor se duerme y la siguiente visita espera unos segundos.', on: false };
}

// ═════════ Resumen ═════════
function stat(value, label, sub) {
  return h('div', { class: 'stat' }, h('div', { class: 'stat__value' }, value), h('div', { class: 'stat__label' }, label), sub ? h('div', { class: 'stat__sub' }, sub) : null);
}

loaders.resumen = async () => {
  const s = await call('/api/admin/stats');
  const phase = s.state.phase;
  $('#state-card').replaceChildren(
    h('div', {}, h('p', { class: 'eyebrow' }, 'Estado actual'), h('strong', {}, PHASE_LABEL[phase])),
    h(
      'div',
      {},
      h('span', { class: `pill ${phase === 'live' ? 'pill--live' : phase === 'pending' ? 'pill--pending' : ''}` }, s.times.eventStart ? fmtDateTime(s.times.eventStart) : 'Configura la fecha en «Evento»'),
    ),
    (() => {
      const k = describeKeepAwake(s.keepAwake);
      return h('p', { class: `keepawake-line ${k.on ? 'is-on' : ''}` }, h('strong', {}, 'Servidor: '), k.text, ' ', h('a', { href: '#evento', onclick: (e) => { e.preventDefault(); openTab('evento'); setTimeout(() => $('#keepawake-card').scrollIntoView({ behavior: 'smooth' }), 400); } }, 'Cambiar'));
    })(),
  );
  $('#stats').replaceChildren(
    stat(s.rsvp.totalPeople, 'Asistentes confirmados', `${s.rsvp.attending} confirmaciones + ${s.rsvp.companions} acompañantes`),
    stat(s.rsvp.declined, 'No asistirán'),
    stat(s.rsvp.responses, 'Respuestas totales'),
    stat(`${s.guests.responded}/${s.guests.invited}`, 'Invitaciones respondidas', `${s.guests.seats} lugares asignados`),
    stat(s.songs.count, 'Canciones sugeridas', `${s.songs.votes} votos`),
    stat(s.photos.pending, 'Fotos por revisar', `${s.photos.approved} aprobadas · ${s.photos.rejected} rechazadas`),
    stat(s.photos.uploaders, 'Personas compartiendo fotos', `${(s.photos.bytes / 1048576).toFixed(1)} MB almacenados`),
  );
  const badge = $('#badge-photos');
  badge.textContent = s.photos.pending;
  badge.hidden = !s.photos.pending;
  $('#preview-hint').hidden = !!s.times.eventStart;
  $$('#preview-links a').forEach((a) => a.classList.toggle('is-disabled', !s.times.eventStart));
  $('#recent').replaceChildren(
    ...(s.recent.length
      ? s.recent.map((r) =>
          h('li', {}, h('span', {}, r.name), h('span', { class: r.attending ? 'yes' : 'no' }, r.attending ? `Sí · ${1 + r.companions}` : 'No')),
        )
      : [h('li', { class: 'muted' }, 'Aún no hay confirmaciones.')]),
  );
};

// ═════════ Evento ═════════
const form = $('#settings-form');
let timeline = [];
let faq = [];

function renderTimelineEditor() {
  $('#timeline-editor').replaceChildren(
    ...timeline.map((it, i) =>
      h(
        'li',
        { class: 'editor__row' },
        h('input', { type: 'time', value: it.time || '', 'aria-label': `Hora de la actividad ${i + 1}`, oninput: (e) => (it.time = e.target.value || null) }),
        h('input', { type: 'text', value: it.title, maxlength: 80, placeholder: 'Actividad', 'aria-label': `Actividad ${i + 1}`, oninput: (e) => (it.title = e.target.value) }),
        h('input', { type: 'text', value: it.detail || '', maxlength: 160, placeholder: 'Detalle (opcional)', 'aria-label': `Detalle ${i + 1}`, oninput: (e) => (it.detail = e.target.value) }),
        h(
          'div',
          { class: 'editor__actions' },
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Subir', disabled: i === 0, onclick: () => move(timeline, i, -1, renderTimelineEditor) }, '↑'),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Bajar', disabled: i === timeline.length - 1, onclick: () => move(timeline, i, 1, renderTimelineEditor) }, '↓'),
          h('button', { type: 'button', class: 'icon-btn icon-btn--danger', 'aria-label': 'Eliminar', onclick: () => { timeline.splice(i, 1); renderTimelineEditor(); } }, '✕'),
        ),
      ),
    ),
  );
}

function renderFaqEditor() {
  $('#faq-editor').replaceChildren(
    ...faq.map((it, i) =>
      h(
        'li',
        { class: 'editor__row editor__row--faq' },
        h(
          'div',
          { class: 'stack' },
          h('input', { type: 'text', value: it.q, maxlength: 160, placeholder: 'Pregunta', 'aria-label': `Pregunta ${i + 1}`, oninput: (e) => (it.q = e.target.value) }),
          (() => {
            const ta = h('textarea', { rows: 2, maxlength: 600, placeholder: 'Respuesta', 'aria-label': `Respuesta ${i + 1}`, oninput: (e) => (it.a = e.target.value) });
            ta.value = it.a;
            return ta;
          })(),
        ),
        h(
          'div',
          { class: 'editor__actions' },
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Subir', disabled: i === 0, onclick: () => move(faq, i, -1, renderFaqEditor) }, '↑'),
          h('button', { type: 'button', class: 'icon-btn icon-btn--danger', 'aria-label': 'Eliminar', onclick: () => { faq.splice(i, 1); renderFaqEditor(); } }, '✕'),
        ),
      ),
    ),
  );
}

function move(arr, i, d, rerender) {
  const j = i + d;
  if (j < 0 || j >= arr.length) return;
  [arr[i], arr[j]] = [arr[j], arr[i]];
  rerender();
}

$('#add-timeline').addEventListener('click', () => {
  timeline.push({ time: null, title: '', detail: '' });
  renderTimelineEditor();
  $('#timeline-editor').lastElementChild?.querySelector('input[type="text"]')?.focus();
});
$('#add-faq').addEventListener('click', () => {
  faq.push({ q: '', a: '' });
  renderFaqEditor();
  $('#faq-editor').lastElementChild?.querySelector('input')?.focus();
});

// ───── Secciones opcionales: regalos y padrinos ─────
let giftItems = [];
let godparentsList = [];

const rowInput = (value, placeholder, maxlength, onInput, label) =>
  h('input', { type: 'text', value: value || '', placeholder, maxlength, 'aria-label': label, oninput: (e) => onInput(e.target.value) });

const rowActions = (arr, i, rerender) =>
  h(
    'div',
    { class: 'editor__actions' },
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Subir', disabled: i === 0, onclick: () => move(arr, i, -1, rerender) }, '↑'),
    h('button', { type: 'button', class: 'icon-btn icon-btn--danger', 'aria-label': 'Eliminar', onclick: () => { arr.splice(i, 1); rerender(); } }, '✕'),
  );

function renderGiftsEditor() {
  $('#gifts-editor').replaceChildren(
    ...giftItems.map((it, i) =>
      h(
        'li',
        { class: 'editor__row editor__row--gift' },
        rowInput(it.label, 'Ej. Liverpool / Lluvia de sobres', 60, (v) => (it.label = v), `Opción ${i + 1}`),
        rowInput(it.detail, 'Dato a copiar (opcional): no. de evento…', 160, (v) => (it.detail = v), `Dato ${i + 1}`),
        rowInput(it.url, 'Enlace https:// (opcional)', 300, (v) => (it.url = v), `Enlace ${i + 1}`),
        rowActions(giftItems, i, renderGiftsEditor),
      ),
    ),
  );
}

function renderGodparentsEditor() {
  $('#godparents-editor').replaceChildren(
    ...godparentsList.map((it, i) =>
      h(
        'li',
        { class: 'editor__row editor__row--pair' },
        rowInput(it.role, 'Ej. Padrinos de velación', 60, (v) => (it.role = v), `Tipo de padrinos ${i + 1}`),
        rowInput(it.names, 'Nombres', 160, (v) => (it.names = v), `Nombres ${i + 1}`),
        rowActions(godparentsList, i, renderGodparentsEditor),
      ),
    ),
  );
}

$('#add-gift').addEventListener('click', () => {
  giftItems.push({ label: '', detail: '', url: '' });
  renderGiftsEditor();
  $('#gifts-editor').lastElementChild?.querySelector('input')?.focus();
});
$('#add-godparent').addEventListener('click', () => {
  godparentsList.push({ role: '', names: '' });
  renderGodparentsEditor();
  $('#godparents-editor').lastElementChild?.querySelector('input')?.focus();
});

function summarizeTimes(t) {
  $('#times-summary').textContent = t.eventStart
    ? `Inicio: ${fmtDateTime(t.eventStart)} · Cierre${t.endEstimated ? ' estimado (12 h después del inicio)' : ''}: ${fmtDateTime(t.eventEnd)} · Galería: ${fmtDateTime(t.galleryUnlockAt)}`
    : 'Sin fecha configurada: la invitación mostrará «Fecha por anunciar» y la galería permanecerá bloqueada.';
}

function fillSettings(data) {
  const s = data.settings;
  for (const k of ['eventDate', 'startTime', 'endDate', 'endTime', 'unlockMode', 'songsMode', 'maxCompanionsDefault', 'rsvpDeadline', 'welcomePhrase', 'invitationMessage', 'thanksMessage', 'musicUrl']) {
    form.elements[k].value = s[k] ?? '';
  }
  form.elements.rsvpEnabled.checked = s.rsvpEnabled;
  form.elements.uploadsEnabled.checked = s.uploadsEnabled;
  form.elements.memoriesEnabled.checked = s.memoriesEnabled !== false;
  timeline = structuredClone(s.timeline);
  faq = structuredClone(s.faq);
  renderTimelineEditor();
  renderFaqEditor();

  form.elements.dressEnabled.checked = !!s.dressCode?.enabled;
  form.elements.dressText.value = s.dressCode?.text || '';
  form.elements.dressSwatch.checked = !!s.dressCode?.swatch;
  form.elements.giftsEnabled.checked = !!s.gifts?.enabled;
  form.elements.giftsTitle.value = s.gifts?.title || 'Mesa de regalos';
  form.elements.giftsText.value = s.gifts?.text || '';
  giftItems = structuredClone(s.gifts?.items || []);
  form.elements.keepAwakeEnabled.checked = !!s.keepAwake?.enabled;
  form.elements.keepAwakeFrom.value = s.keepAwake?.from || '';
  form.elements.keepAwakeStop.checked = s.keepAwake?.stopAfterEvent !== false;
  const ka = describeKeepAwake(data.keepAwake);
  $('#keepawake-status').textContent = ka.text;
  $('#keepawake-status').classList.toggle('is-on', ka.on);
  form.elements.godparentsEnabled.checked = !!s.godparents?.enabled;
  godparentsList = structuredClone(s.godparents?.list || []);
  renderGiftsEditor();
  renderGodparentsEditor();

  summarizeTimes(data.times);
}

loaders.evento = async () => fillSettings(await call('/api/admin/settings'));

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#settings-error').textContent = '';
  const f = form.elements;
  const body = {
    eventDate: f.eventDate.value || null,
    startTime: f.startTime.value,
    endDate: f.endDate.value || null,
    endTime: f.endTime.value || null,
    unlockMode: f.unlockMode.value,
    songsMode: f.songsMode.value,
    maxCompanionsDefault: Number.parseInt(f.maxCompanionsDefault.value, 10),
    rsvpDeadline: f.rsvpDeadline.value || null,
    rsvpEnabled: f.rsvpEnabled.checked,
    uploadsEnabled: f.uploadsEnabled.checked,
    memoriesEnabled: f.memoriesEnabled.checked,
    welcomePhrase: f.welcomePhrase.value,
    invitationMessage: f.invitationMessage.value,
    thanksMessage: f.thanksMessage.value,
    musicUrl: f.musicUrl.value.trim(),
    timeline: timeline.filter((t) => t.title.trim()),
    faq: faq.filter((q) => q.q.trim() && q.a.trim()),
    dressCode: { enabled: f.dressEnabled.checked, text: f.dressText.value, swatch: f.dressSwatch.checked },
    gifts: {
      enabled: f.giftsEnabled.checked,
      title: f.giftsTitle.value.trim() || 'Mesa de regalos',
      text: f.giftsText.value,
      items: giftItems.filter((it) => it.label.trim()).map((it) => ({ ...it, url: (it.url || '').trim() })),
    },
    keepAwake: {
      enabled: f.keepAwakeEnabled.checked,
      from: f.keepAwakeFrom.value || null,
      stopAfterEvent: f.keepAwakeStop.checked,
    },
    godparents: {
      enabled: f.godparentsEnabled.checked,
      list: godparentsList.filter((it) => it.role.trim() && it.names.trim()),
    },
  };
  if (body.dressCode.enabled && !body.dressCode.text.trim()) {
    $('#settings-error').textContent = 'Escribe el código de vestimenta o desactiva la sección.';
    return;
  }
  if (body.gifts.enabled && !body.gifts.text.trim() && !body.gifts.items.length) {
    $('#settings-error').textContent = 'Agrega un mensaje u opción de regalos, o desactiva la sección.';
    return;
  }
  if (body.godparents.enabled && !body.godparents.list.length) {
    $('#settings-error').textContent = 'Agrega al menos unos padrinos, o desactiva la sección.';
    return;
  }
  if (Number.isNaN(body.maxCompanionsDefault)) body.maxCompanionsDefault = 0;
  const btn = form.querySelector('[type="submit"]');
  btn.disabled = true;
  try {
    const data = await api('/api/admin/settings', { method: 'PUT', body });
    fillSettings(data);
    toast('Cambios guardados ✦');
  } catch (err) {
    if (err.status === 401) showLogin();
    $('#settings-error').textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

// ═════════ Invitados ═════════
async function copy(text, msg = 'Copiado') {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg);
  } catch {
    prompt('Copia el texto:', text);
  }
}

loaders.invitados = async () => {
  const { guests, publicUrl } = await call('/api/admin/guests');
  const responded = guests.filter((g) => g.attending !== null).length;
  $('#guests-summary').textContent = `${guests.length} invitaciones · ${guests.reduce((a, g) => a + g.seats, 0)} lugares · ${responded} respondidas`;
  const head = h('thead', {}, h('tr', {}, ...['Invitado', 'Lugares', 'Estado', 'Enlace', ''].map((t) => h('th', {}, t))));
  const rows = guests.map((g) => {
    const link = `${publicUrl}/?i=${g.code}`;
    const msg = `✨🌙 ${g.name}: estás invitado(a) a los XV años de Ámbar Azul Muñoz Lira — «Una noche bajo las estrellas». Tu invitación (${g.seats} lugar${g.seats > 1 ? 'es' : ''}): ${link}`;
    const status =
      g.attending === null
        ? h('span', { class: 'wait' }, 'Sin respuesta')
        : g.attending
          ? h('span', { class: 'yes' }, `Asistirá · ${1 + g.companions} persona${g.companions ? 's' : ''}`)
          : h('span', { class: 'no' }, 'No asistirá');
    return h(
      'tr',
      {},
      h('td', {}, g.name),
      h('td', { class: 'num' }, g.seats),
      h('td', {}, status),
      h('td', {}, h('code', {}, g.code)),
      h(
        'td',
        {},
        h(
          'div',
          { class: 'actions' },
          h('button', { type: 'button', class: 'icon-btn', onclick: () => copy(link, 'Enlace copiado') }, 'Copiar enlace'),
          h('a', { class: 'icon-btn', href: `https://wa.me/?text=${encodeURIComponent(msg)}`, target: '_blank', rel: 'noopener' }, 'WhatsApp'),
          h(
            'button',
            {
              type: 'button',
              class: 'icon-btn',
              onclick: async () => {
                const name = prompt('Nombre del invitado o familia:', g.name);
                if (name === null) return;
                const seats = Number.parseInt(prompt('Lugares asignados (incluye a la persona invitada):', g.seats), 10);
                if (!seats) return;
                await call(`/api/admin/guests/${g.id}`, { method: 'PUT', body: { name, seats } });
                loaders.invitados();
              },
            },
            'Editar',
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'icon-btn icon-btn--danger',
              onclick: async () => {
                if (!confirm(`¿Eliminar la invitación de «${g.name}»? Su confirmación (si existe) se conservará sin enlace.`)) return;
                await call(`/api/admin/guests/${g.id}`, { method: 'DELETE' });
                loaders.invitados();
              },
            },
            'Eliminar',
          ),
        ),
      ),
    );
  });
  $('#guests-table').replaceChildren(head, h('tbody', {}, ...(rows.length ? rows : [h('tr', {}, h('td', { colspan: 5, class: 'muted' }, 'Aún no hay invitaciones personalizadas.'))])));
};

$('#guest-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target.elements;
  $('#guest-error').textContent = '';
  try {
    await api('/api/admin/guests', { method: 'POST', body: { name: f.name.value, seats: Number.parseInt(f.seats.value, 10) } });
    f.name.value = '';
    f.name.focus();
    toast('Invitación creada');
    loaders.invitados();
  } catch (err) {
    if (err.status === 401) showLogin();
    $('#guest-error').textContent = err.message;
  }
});

// ═════════ Confirmaciones ═════════
let rsvpFilter = 'all';
$$('#rsvp-filters .chip').forEach((c) =>
  c.addEventListener('click', () => {
    rsvpFilter = c.dataset.filter;
    $$('#rsvp-filters .chip').forEach((x) => x.classList.toggle('is-active', x === c));
    loaders.confirmaciones();
  }),
);

loaders.confirmaciones = async () => {
  const { rsvps } = await call('/api/admin/rsvps');
  const yes = rsvps.filter((r) => r.attending);
  const people = yes.reduce((a, r) => a + 1 + r.companions, 0);
  $('#rsvps-summary').textContent = `${rsvps.length} respuestas · ${yes.length} asisten (${people} personas en total) · ${rsvps.length - yes.length} no asisten`;
  const list = rsvps.filter((r) => rsvpFilter === 'all' || (rsvpFilter === 'yes' ? r.attending : !r.attending));
  const head = h('thead', {}, h('tr', {}, ...['Nombre', 'Asiste', 'Acomp.', 'Total', 'Invitación', 'Comentario', 'Fecha', ''].map((t) => h('th', {}, t))));
  const rows = list.map((r) =>
    h(
      'tr',
      {},
      h('td', {}, r.name),
      h('td', {}, h('span', { class: r.attending ? 'yes' : 'no' }, r.attending ? 'Sí' : 'No')),
      h('td', { class: 'num' }, r.attending ? r.companions : '—'),
      h('td', { class: 'num' }, r.attending ? 1 + r.companions : '—'),
      h('td', {}, r.guest_name ? `${r.guest_name} (${r.guest_seats})` : h('span', { class: 'wait' }, 'General')),
      h('td', { class: 'comment' }, r.comment || ''),
      h('td', {}, fmtShort(r.updated_at)),
      h(
        'td',
        {},
        h(
          'button',
          {
            type: 'button',
            class: 'icon-btn icon-btn--danger',
            onclick: async () => {
              if (!confirm(`¿Eliminar la confirmación de «${r.name}»?`)) return;
              await call(`/api/admin/rsvps/${r.id}`, { method: 'DELETE' });
              loaders.confirmaciones();
            },
          },
          'Eliminar',
        ),
      ),
    ),
  );
  $('#rsvps-table').replaceChildren(head, h('tbody', {}, ...(rows.length ? rows : [h('tr', {}, h('td', { colspan: 8, class: 'muted' }, 'Sin registros.'))])));
};

// ═════════ Canciones ═════════
loaders.canciones = async () => {
  const { songs } = await call('/api/admin/songs');
  const head = h('thead', {}, h('tr', {}, ...['', 'Canción', 'Artista', 'Votos', 'Sugerida por', 'Fecha', ''].map((t) => h('th', {}, t))));
  const rows = songs.map((s) =>
    h(
      'tr',
      {},
      h('td', {}, s.cover_url ? h('img', { class: 'song-cover', src: s.cover_url, alt: '', width: 40, height: 40, loading: 'lazy' }) : ''),
      h(
        'td',
        {},
        s.deezer_id
          ? h('a', { href: `https://www.deezer.com/track/${s.deezer_id}`, target: '_blank', rel: 'noopener', title: 'Abrir en Deezer' }, s.title)
          : s.title,
      ),
      h('td', {}, s.artist),
      h('td', { class: 'num' }, s.votes),
      h('td', {}, s.guest_name || h('span', { class: 'wait' }, 'Anónimo')),
      h('td', {}, fmtShort(s.created_at)),
      h(
        'td',
        {},
        h(
          'button',
          {
            type: 'button',
            class: 'icon-btn icon-btn--danger',
            onclick: async () => {
              if (!confirm(`¿Eliminar «${s.title}»?`)) return;
              await call(`/api/admin/songs/${s.id}`, { method: 'DELETE' });
              loaders.canciones();
            },
          },
          'Eliminar',
        ),
      ),
    ),
  );
  $('#songs-table').replaceChildren(head, h('tbody', {}, ...(rows.length ? rows : [h('tr', {}, h('td', { colspan: 7, class: 'muted' }, 'Aún no hay sugerencias.'))])));
};

// ═════════ Fotografías ═════════
let photoStatus = 'pending';
let selected = new Set();
let photos = [];

$$('#photo-filters .chip').forEach((c) =>
  c.addEventListener('click', () => {
    photoStatus = c.dataset.status;
    $$('#photo-filters .chip').forEach((x) => x.classList.toggle('is-active', x === c));
    loaders.fotos();
  }),
);

function syncSelection() {
  $('#selected-count').textContent = `${selected.size} seleccionada${selected.size === 1 ? '' : 's'}`;
  $$('[data-bulk]').forEach((b) => (b.disabled = selected.size === 0));
  $('#select-all').checked = photos.length > 0 && selected.size === photos.length;
}

$('#select-all').addEventListener('change', (e) => {
  selected = e.target.checked ? new Set(photos.map((p) => p.id)) : new Set();
  renderPhotos();
});

$$('[data-bulk]').forEach((b) =>
  b.addEventListener('click', async () => {
    const action = b.dataset.bulk;
    if (action === 'delete' && !confirm(`¿Eliminar definitivamente ${selected.size} fotografía(s)? Esta acción no se puede deshacer.`)) return;
    const res = await call('/api/admin/photos/bulk', { method: 'POST', body: { ids: [...selected], action } });
    toast(`${res.done} fotografía(s) actualizadas`);
    selected.clear();
    loaders.fotos();
  }),
);

const STATUS_LABEL = { pending: 'Pendiente', approved: 'Aprobada', rejected: 'Rechazada' };

async function setStatus(p, status) {
  await call(`/api/admin/photos/${p.id}/status`, { method: 'POST', body: { status } });
  toast(status === 'approved' ? 'Fotografía aprobada' : status === 'rejected' ? 'Fotografía rechazada' : 'Marcada como pendiente');
  loaders.fotos();
}

function renderPhotos() {
  $('#photo-grid').replaceChildren(
    ...photos.map((p) => {
      const cb = h('input', {
        type: 'checkbox',
        class: 'pcard__select',
        'aria-label': 'Seleccionar fotografía',
        onchange: (e) => {
          if (e.target.checked) selected.add(p.id);
          else selected.delete(p.id);
          e.target.closest('.pcard').classList.toggle('is-selected', e.target.checked);
          syncSelection();
        },
      });
      cb.checked = selected.has(p.id);
      return h(
        'article',
        { class: `pcard${selected.has(p.id) ? ' is-selected' : ''}` },
        h('a', { class: 'pcard__img', href: p.url, target: '_blank', rel: 'noopener', title: 'Abrir en tamaño completo' }, h('img', { src: p.thumb_url, alt: 'Fotografía enviada', loading: 'lazy' })),
        cb,
        h('span', { class: `pill pcard__status ${p.status === 'approved' ? 'pill--live' : p.status === 'pending' ? 'pill--pending' : ''}` }, STATUS_LABEL[p.status]),
        h(
          'div',
          { class: 'pcard__body' },
          h('div', {}, h('strong', {}, p.uploader_name || 'Anónimo'), ` · ${fmtShort(p.created_at)}`),
          h('div', {}, `${p.width}×${p.height} · ${(p.bytes / 1024).toFixed(0)} KB · disp. ${p.device}`),
          h(
            'div',
            { class: 'pcard__actions' },
            p.status !== 'approved' ? h('button', { type: 'button', class: 'btn btn--primary btn--sm', onclick: () => setStatus(p, 'approved') }, 'Aprobar') : null,
            p.status !== 'rejected' ? h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => setStatus(p, 'rejected') }, 'Rechazar') : null,
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn--danger btn--sm',
                onclick: async () => {
                  if (!confirm('¿Eliminar definitivamente esta fotografía?')) return;
                  await call(`/api/admin/photos/${p.id}`, { method: 'DELETE' });
                  toast('Fotografía eliminada');
                  loaders.fotos();
                },
              },
              'Eliminar',
            ),
          ),
        ),
      );
    }),
  );
  $('#photos-empty').hidden = photos.length > 0;
  syncSelection();
}

loaders.fotos = async () => {
  const [{ photos: list }, me] = await Promise.all([call(`/api/admin/photos?status=${photoStatus}`), call('/api/admin/me')]);
  photos = list;
  selected = new Set([...selected].filter((id) => photos.some((p) => p.id === id)));
  $('#photos-storage').textContent = `Fotos: ${me.storage === 'cloudinary' ? 'Cloudinary (nube)' : 'servidor local'} · Base de datos: ${me.database === 'turso' ? 'Turso (nube)' : 'local'}`;
  renderPhotos();
  if (photoStatus === 'pending') {
    const badge = $('#badge-photos');
    badge.textContent = photos.length;
    badge.hidden = !photos.length;
  }
};

// ═════════ Inicio ═════════
api('/api/admin/me')
  .then(showApp)
  .catch(showLogin);
