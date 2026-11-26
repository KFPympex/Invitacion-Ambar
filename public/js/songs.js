import { $, h, icon, setFieldError, clearErrors, liveClearErrors, setBusy } from './dom.js';
import { api } from './api.js';
import { starBurst } from './fx.js';

/**
 * Sugerencias musicales con buscador (catálogo público de Deezer) y captura manual.
 * Patrón ARIA "combobox" con lista: flechas ↑/↓, Enter para elegir y Escape para cerrar.
 */
export function initSongs() {
  const form = $('#song-form');
  const input = $('#song-query');
  const list = $('#song-results');
  const spinner = $('#song-spinner');
  const live = $('#song-live');
  const searchField = $('#song-search-field');
  const picked = $('#song-picked');
  const manual = $('#song-manual');
  const manualToggle = $('#song-manual-toggle');
  const ok = $('#song-ok');
  const notice = $('#songs-notice');
  const topList = $('#songs-list');
  const topPanel = $('#songs-list-panel');
  liveClearErrors(form);

  let results = [];
  let active = -1;
  let choice = null; // canción elegida del buscador
  let manualMode = false;
  let timer = null;
  let controller = null;
  let lastQuery = '';

  // ───────── Lista de resultados ─────────
  function close() {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  }

  function highlight(i) {
    active = i;
    [...list.children].forEach((li, idx) => li.setAttribute('aria-selected', String(idx === i)));
    const el = list.children[i];
    if (el && el.id) {
      input.setAttribute('aria-activedescendant', el.id);
      el.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }

  function render(message) {
    if (message) {
      list.replaceChildren(h('li', { class: 'combo__empty', role: 'presentation' }, message));
    } else {
      list.replaceChildren(
        ...results.map((r, i) =>
          h(
            'li',
            {
              id: `song-opt-${i}`,
              class: 'combo__opt',
              role: 'option',
              'aria-selected': 'false',
              onmousedown: (e) => e.preventDefault(), // evita perder el foco antes del clic
              onclick: () => pick(r),
            },
            r.cover
              ? h('img', { class: 'combo__cover', src: r.cover, alt: '', width: 40, height: 40, loading: 'lazy' })
              : h('span', { class: 'combo__cover combo__cover--empty' }, icon('music')),
            h('span', { class: 'combo__text' }, h('span', { class: 'combo__title' }, r.title), h('span', { class: 'combo__artist' }, r.artist)),
          ),
        ),
      );
    }
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    active = -1;
  }

  async function search(q) {
    controller?.abort();
    controller = new AbortController();
    spinner.hidden = false;
    try {
      const res = await api(`/api/songs/search?q=${encodeURIComponent(q)}`, { signal: controller.signal });
      if (q !== input.value.trim()) return; // llegó tarde una búsqueda anterior
      results = res.results;
      if (results.length) {
        render();
        live.textContent = `${results.length} resultado${results.length === 1 ? '' : 's'}. Usa las flechas para elegir.`;
      } else {
        render('Sin resultados. Prueba con otras palabras o escríbela a mano.');
        live.textContent = 'Sin resultados.';
      }
    } catch (err) {
      if (err.name === 'AbortError') return;
      results = [];
      render(err.message || 'La búsqueda no está disponible. Escríbela a mano.');
    } finally {
      spinner.hidden = true;
    }
  }

  input.addEventListener('input', () => {
    const q = input.value.trim();
    clearTimeout(timer);
    ok.textContent = '';
    if (q.length < 2) {
      controller?.abort();
      spinner.hidden = true;
      close();
      return;
    }
    if (q === lastQuery && results.length) return render();
    timer = setTimeout(() => {
      lastQuery = q;
      search(q);
    }, 350);
  });

  input.addEventListener('keydown', (e) => {
    if (list.hidden || !results.length) {
      if (e.key === 'Enter') e.preventDefault(); // no enviar el formulario a medias
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      highlight((active + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      highlight(active <= 0 ? results.length - 1 : active - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (active >= 0) pick(results[active]);
    } else if (e.key === 'Escape') {
      close();
    }
  });
  input.addEventListener('blur', () => setTimeout(close, 150));
  input.addEventListener('focus', () => {
    if (results.length && input.value.trim().length >= 2) render();
  });

  // ───────── Elegir / cambiar ─────────
  function pick(r) {
    choice = r;
    close();
    const cover = $('#song-picked-cover');
    if (r.cover) {
      cover.src = r.cover;
      cover.hidden = false;
    } else cover.hidden = true;
    $('#song-picked-title').textContent = r.title;
    $('#song-picked-artist').textContent = r.artist;
    searchField.hidden = true;
    picked.hidden = false;
    manualToggle.hidden = true;
    setFieldError(form, 'query', '');
    live.textContent = `Elegiste ${r.title} de ${r.artist}.`;
    $('#song-change').focus();
  }

  function resetChoice(focus = true) {
    choice = null;
    picked.hidden = true;
    searchField.hidden = manualMode;
    manualToggle.hidden = false;
    input.value = '';
    results = [];
    lastQuery = '';
    if (focus) (manualMode ? $('#song-title') : input).focus();
  }
  $('#song-change').addEventListener('click', () => resetChoice());

  function setManual(on) {
    manualMode = on;
    manual.hidden = !on;
    searchField.hidden = on || !!choice;
    manualToggle.textContent = on ? 'Mejor buscarla en la lista' : '¿No la encuentras? Escríbela a mano';
    manualToggle.setAttribute('aria-expanded', String(on));
    close();
    clearErrors(form);
    if (on) {
      if (input.value.trim() && !form.elements.title.value) form.elements.title.value = input.value.trim();
      $('#song-title').focus();
    } else input.focus();
  }
  manualToggle.addEventListener('click', () => setManual(!manualMode));

  // ───────── Enviar ─────────
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors(form);
    ok.textContent = '';
    const body = { guestName: form.elements.guestName.value.trim(), website: form.elements.website.value };

    if (choice) {
      Object.assign(body, { deezerId: choice.id, title: choice.title, artist: choice.artist });
    } else if (manualMode) {
      const title = form.elements.title.value.trim();
      const artist = form.elements.artist.value.trim();
      if (!title) setFieldError(form, 'title', 'Escribe el nombre de la canción.');
      if (!artist) setFieldError(form, 'artist', 'Escribe el nombre del artista.');
      if (!title || !artist) {
        form.querySelector('.has-error input')?.focus();
        return;
      }
      Object.assign(body, { title, artist });
    } else {
      setFieldError(
        form,
        'query',
        input.value.trim() ? 'Elige una canción de la lista, o escríbela a mano.' : 'Busca una canción y elígela de la lista.',
      );
      input.focus();
      return;
    }

    const btn = form.querySelector('[type="submit"]');
    setBusy(btn, true);
    try {
      const res = await api('/api/songs', { method: 'POST', body });
      ok.textContent = res.duplicate
        ? `¡Alguien más ya pidió «${res.song.title}»! Sumamos tu voto ✦`
        : `¡Gracias! «${res.song.title}» ya está en la lista del DJ ✦`;
      form.elements.title.value = '';
      form.elements.artist.value = '';
      resetChoice(false);
      loadTop();
      starBurst(btn, { count: 14, spread: 110 });
    } catch (err) {
      $('#song-error').textContent = err.message;
    } finally {
      setBusy(btn, false);
    }
  });

  // ───────── "Lo que están pidiendo" ─────────
  async function loadTop() {
    try {
      const { songs } = await api('/api/songs');
      topList.replaceChildren(
        ...songs.map((s) =>
          h(
            'li',
            {},
            s.cover_url
              ? h('img', { class: 'song__cover', src: s.cover_url, alt: '', width: 40, height: 40, loading: 'lazy' })
              : h('span', { class: 'song__cover song__cover--empty' }, icon('music')),
            h('div', {}, h('span', { class: 'song__title' }, s.title), h('span', { class: 'song__artist' }, s.artist)),
            s.votes > 1 ? h('span', { class: 'song__votes' }, `♥ ${s.votes}`) : h('span'),
          ),
        ),
      );
      topPanel.hidden = songs.length === 0;
    } catch {
      /* lista opcional */
    }
  }

  /** Estado según el selector del panel (abiertas / solo el día del evento / cerradas). */
  function apply(config) {
    const st = config.songs || { open: true };
    const section = $('#canciones');
    const dock = $('#dock-songs');
    if (st.reason === 'closed') {
      section.hidden = true;
      if (dock) dock.hidden = true;
      return;
    }
    form.hidden = !st.open;
    notice.hidden = st.open;
    if (st.reason === 'notYet') {
      $('#songs-notice-text').textContent =
        'Las sugerencias se abrirán el día de la fiesta. ¡Ve pensando qué canción no puede faltar!';
    }
  }

  loadTop();
  return { apply, reload: loadTop };
}
