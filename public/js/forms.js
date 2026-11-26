import { $, h, store, setFieldError, clearErrors, liveClearErrors, setBusy, toast } from './dom.js';
import { api } from './api.js';

const RSVP_KEY = 'xv_rsvp';

/** Confirmación de asistencia */
export function initRsvp(app) {
  const form = $('#rsvp-form');
  const done = $('#rsvp-done');
  const closed = $('#rsvp-closed');
  const compField = $('#companions-field');
  const compInput = $('#rsvp-companions');
  const compHelp = $('#companions-help');
  const minus = form.querySelector('[data-step="-1"]');
  const plus = form.querySelector('[data-step="1"]');

  let max = 0;
  liveClearErrors(form);

  function syncStepper() {
    const v = Math.min(max, Math.max(0, Number.parseInt(compInput.value, 10) || 0));
    compInput.value = v;
    minus.disabled = v <= 0;
    plus.disabled = v >= max;
  }

  function syncAttending() {
    const yes = form.elements.attending.value === 'yes';
    compField.hidden = !yes || max === 0;
  }

  function showDone(saved) {
    form.hidden = true;
    done.hidden = false;
    const title = $('#rsvp-done-title');
    const text = $('#rsvp-done-text');
    if (saved.attending) {
      title.textContent = '¡Gracias por confirmar!';
      const extra = saved.companions > 0 ? ` junto con ${saved.companions} acompañante${saved.companions > 1 ? 's' : ''}` : '';
      text.textContent = `${saved.name}, registramos tu asistencia${extra}. ¡Nos vemos bajo las estrellas!`;
    } else {
      title.textContent = 'Gracias por avisarnos';
      text.textContent = `${saved.name}, lamentamos que no puedas acompañarnos. Te tendremos presente esa noche.`;
    }
  }

  function apply(config) {
    const guest = config.guest;
    max = guest ? guest.maxCompanions : config.rsvp.maxCompanions;
    compInput.max = String(max);
    compHelp.textContent = guest
      ? `Tu invitación incluye ${guest.seats} lugar${guest.seats > 1 ? 'es' : ''} (tú y hasta ${max} acompañante${max === 1 ? '' : 's'}).`
      : `Puedes registrar hasta ${max} acompañante${max === 1 ? '' : 's'}.`;
    if (guest && !form.elements.name.value) form.elements.name.value = guest.name;
    syncStepper();
    syncAttending();

    if (config.rsvp.deadline && config.rsvp.open) {
      const d = new Date(`${config.rsvp.deadline}T12:00:00`);
      $('#rsvp-sub').textContent = `Te agradeceremos confirmar a más tardar el ${d.toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })}.`;
    }

    const saved = store.get(RSVP_KEY);
    const guestSaved = guest?.rsvp ? { name: guest.name, ...guest.rsvp } : null;
    closed.hidden = config.rsvp.open;
    if (!config.rsvp.open) {
      form.hidden = true;
      if (saved || guestSaved) showDone(saved || guestSaved);
      $('#rsvp-edit').hidden = true;
      return;
    }
    if ((saved && (!guest || saved.inviteCode === guest.code)) || guestSaved) {
      showDone(saved || guestSaved);
    }
  }

  form.addEventListener('change', (e) => {
    if (e.target.name === 'attending') {
      syncAttending();
      setFieldError(form, 'attending', '');
    }
  });
  compInput.addEventListener('input', syncStepper);
  [minus, plus].forEach((b) =>
    b.addEventListener('click', () => {
      compInput.value = (Number.parseInt(compInput.value, 10) || 0) + Number(b.dataset.step);
      syncStepper();
    }),
  );

  $('#rsvp-edit').addEventListener('click', () => {
    const saved = store.get(RSVP_KEY);
    if (saved) {
      form.elements.name.value = saved.name;
      form.elements.attending.value = saved.attending ? 'yes' : 'no';
      compInput.value = saved.companions || 0;
      form.elements.comment.value = saved.comment || '';
    }
    syncStepper();
    syncAttending();
    done.hidden = true;
    form.hidden = false;
    form.elements.name.focus();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    const name = form.elements.name.value.trim();
    const att = form.elements.attending.value;
    let ok = true;
    if (name.length < 2) {
      setFieldError(form, 'name', 'Escribe tu nombre (mínimo 2 letras).');
      ok = false;
    }
    if (!att) {
      setFieldError(form, 'attending', 'Elige una opción.');
      ok = false;
    }
    const companions = att === 'yes' ? Number.parseInt(compInput.value, 10) || 0 : 0;
    if (companions > max) {
      setFieldError(form, 'companions', `Máximo ${max} acompañante(s).`);
      ok = false;
    }
    if (!ok) {
      form.querySelector('.has-error input, .has-error textarea')?.focus();
      return;
    }

    const saved = store.get(RSVP_KEY);
    const btn = form.querySelector('[type="submit"]');
    setBusy(btn, true);
    try {
      const res = await api('/api/rsvp', {
        method: 'POST',
        body: {
          name,
          attending: att === 'yes',
          companions,
          comment: form.elements.comment.value.trim(),
          inviteCode: app.config.guest?.code || undefined,
          editToken: saved?.editToken || undefined,
          website: form.elements.website.value,
        },
      });
      const record = { ...res.rsvp, editToken: res.editToken, inviteCode: app.config.guest?.code || null };
      store.set(RSVP_KEY, record);
      showDone(record);
      done.focus();
      toast(res.updated ? 'Tu respuesta se actualizó ✦' : '¡Confirmación recibida! ✦');
    } catch (err) {
      if (err.data?.field) setFieldError(form, err.data.field, err.message);
      else $('#rsvp-error').textContent = err.message;
    } finally {
      setBusy(btn, false);
    }
  });

  return { apply };
}

/** Sugerencias musicales */
export function initSongs() {
  const form = $('#song-form');
  const list = $('#songs-list');
  const panel = $('#songs-list-panel');
  const ok = $('#song-ok');
  liveClearErrors(form);

  async function loadSongs() {
    try {
      const { songs } = await api('/api/songs');
      list.replaceChildren(
        ...songs.map((s) =>
          h(
            'li',
            {},
            h('div', {}, h('span', { class: 'song__title' }, s.title), h('span', { class: 'song__artist' }, s.artist)),
            s.votes > 1 ? h('span', { class: 'song__votes' }, `♥ ${s.votes}`) : h('span'),
          ),
        ),
      );
      panel.hidden = songs.length === 0;
    } catch {
      /* lista opcional */
    }
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    ok.textContent = '';
    const title = form.elements.title.value.trim();
    const artist = form.elements.artist.value.trim();
    let valid = true;
    if (!title) {
      setFieldError(form, 'title', 'Escribe el nombre de la canción.');
      valid = false;
    }
    if (!artist) {
      setFieldError(form, 'artist', 'Escribe el nombre del artista.');
      valid = false;
    }
    if (!valid) {
      form.querySelector('.has-error input')?.focus();
      return;
    }
    const btn = form.querySelector('[type="submit"]');
    setBusy(btn, true);
    try {
      const res = await api('/api/songs', {
        method: 'POST',
        body: { title, artist, guestName: form.elements.guestName.value.trim(), website: form.elements.website.value },
      });
      ok.textContent = res.duplicate
        ? '¡Alguien más ya la había pedido! Sumamos tu voto ✦'
        : '¡Gracias! Tu canción ya está en la lista del DJ ✦';
      form.elements.title.value = '';
      form.elements.artist.value = '';
      form.elements.title.focus();
      loadSongs();
    } catch (err) {
      $('#song-error').textContent = err.message;
    } finally {
      setBusy(btn, false);
    }
  });

  loadSongs();
  return { reload: loadSongs };
}
