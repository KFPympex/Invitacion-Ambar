import { $, h, icon, store, toast, splitDuration, pad } from './dom.js';
import { api, uploadWithProgress } from './api.js';

const OWNER_KEY = 'xv_owner';
const MAX_FILES = 10;
const MAX_ORIGINAL_MB = 30;
const FULL_SIDE = 2048;
const THUMB_SIDE = 640;

/** Identificador anónimo del dispositivo: permite ver y borrar las fotos propias. */
function ownerToken() {
  let t = store.get(OWNER_KEY);
  if (typeof t !== 'string' || !/^[a-f0-9]{48}$/.test(t)) {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    t = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    store.set(OWNER_KEY, t);
  }
  return t;
}

// ───────── Optimización en el navegador ─────────
async function decode(file) {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      /* se intenta con <img> */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function render(source, maxSide, quality) {
  const sw = source.width || source.naturalWidth;
  const sh = source.height || source.naturalHeight;
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale));
  const hgt = Math.max(1, Math.round(sh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = hgt;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, hgt);
  ctx.drawImage(source, 0, 0, w, hgt);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('No se pudo procesar la imagen'))), 'image/jpeg', quality),
  );
}

/** Reescala a JPEG (elimina también metadatos como la ubicación GPS). */
export async function optimize(file) {
  const bitmap = await decode(file);
  const [full, thumb] = await Promise.all([render(bitmap, FULL_SIDE, 0.84), render(bitmap, THUMB_SIDE, 0.76)]);
  bitmap.close?.();
  return { full, thumb };
}

// ───────── Visor a pantalla completa ─────────
let sharedLightbox = null;
/** Un solo visor para toda la página (galería de invitados y fotos de Ámbar). */
export function getLightbox() {
  return (sharedLightbox ||= createLightbox());
}

function createLightbox() {
  const dlg = $('#lightbox');
  const img = $('#lightbox-img');
  const cap = $('#lightbox-caption');
  let items = [];
  let index = 0;

  function show(i) {
    if (!items.length) return;
    index = (i + items.length) % items.length;
    const p = items[index];
    img.src = p.url;
    img.alt = p.alt || (p.uploader_name ? `Fotografía compartida por ${p.uploader_name}` : 'Fotografía compartida por un invitado');
    const label = p.caption || (p.uploader_name ? `✦ ${p.uploader_name}` : '');
    cap.textContent = [label, `${index + 1} / ${items.length}`].filter(Boolean).join('   ·   ');
    // precarga de la siguiente
    const next = items[(index + 1) % items.length];
    if (next) new Image().src = next.url;
  }

  dlg.querySelector('[data-close]').addEventListener('click', () => dlg.close());
  dlg.querySelector('.lightbox__prev').addEventListener('click', () => show(index - 1));
  dlg.querySelector('.lightbox__next').addEventListener('click', () => show(index + 1));
  dlg.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') show(index - 1);
    if (e.key === 'ArrowRight') show(index + 1);
  });
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.classList.contains('lightbox__figure')) dlg.close();
  });
  dlg.addEventListener('close', () => {
    img.removeAttribute('src');
  });

  // Deslizar para cambiar de foto
  let startX = null;
  const fig = dlg.querySelector('.lightbox__figure');
  fig.addEventListener('pointerdown', (e) => (startX = e.clientX));
  fig.addEventListener('pointerup', (e) => {
    if (startX === null) return;
    const dx = e.clientX - startX;
    startX = null;
    if (Math.abs(dx) > 50) show(index + (dx < 0 ? 1 : -1));
  });

  return {
    open(list, i) {
      items = list;
      const multiple = list.length > 1;
      dlg.querySelectorAll('.lightbox__nav').forEach((b) => (b.hidden = !multiple));
      dlg.showModal();
      show(i);
    },
  };
}

// ───────── Galería ─────────
export function initGallery(app) {
  const locked = $('#gallery-locked');
  const open = $('#gallery-open');
  const grid = $('#gallery-grid');
  const empty = $('#gallery-empty');
  const more = $('#gallery-more');
  const count = $('#gallery-count');
  const cta = $('#gallery-cta');
  const lightbox = getLightbox();
  const token = ownerToken();

  let approved = [];
  let mine = [];
  let cursor = null;
  let loaded = false;
  let refreshTimer = null;

  function visibleList() {
    const mineIds = new Set(mine.map((p) => p.id));
    const pendingMine = mine.filter((p) => p.status !== 'approved');
    return [...pendingMine, ...approved.map((p) => (mineIds.has(p.id) ? { ...p, own: true } : p))];
  }

  function card(p, list, i) {
    const own = p.own || p.status;
    const status = p.status && p.status !== 'approved' ? p.status : null;
    const img = h('img', {
      src: p.thumb_url,
      alt: p.uploader_name ? `Fotografía de ${p.uploader_name}` : 'Fotografía compartida por un invitado',
      loading: 'lazy',
      decoding: 'async',
      width: p.width || null,
      height: p.height || null,
    });
    if (p.width && p.height) img.style.aspectRatio = `${p.width} / ${p.height}`;
    const children = [
      h('button', { type: 'button', class: 'photo__open', 'aria-label': 'Ver en pantalla completa', onclick: () => lightbox.open(list, i) }, img),
    ];
    if (status) {
      children.push(
        h('span', { class: `photo__badge photo__badge--${status}` }, status === 'pending' ? 'En revisión' : 'No publicada'),
      );
    }
    children.push(h('div', { class: 'photo__meta' }, h('span', { class: 'photo__by' }, p.uploader_name ? `✦ ${p.uploader_name}` : '')));
    if (own) {
      children.push(
        h(
          'button',
          { type: 'button', class: 'icon-btn photo__delete', 'aria-label': 'Eliminar mi fotografía', onclick: () => remove(p) },
          icon('trash'),
        ),
      );
    }
    return h('figure', { class: `photo${status ? ` photo--${status}` : ''}` }, ...children);
  }

  function renderGrid() {
    const list = visibleList();
    grid.replaceChildren(...list.map((p, i) => card(p, list, i)));
    empty.hidden = list.length > 0;
    more.hidden = !cursor;
  }

  async function load(reset = true) {
    try {
      const qs = !reset && cursor ? `?before=${cursor}` : '';
      const res = await api(`/api/photos${qs}`, { headers: { 'X-Owner-Token': token } });
      if (reset) {
        approved = res.photos;
        mine = res.mine;
      } else {
        approved = approved.concat(res.photos);
      }
      cursor = res.nextCursor;
      count.textContent = res.total ? `${res.total} recuerdo${res.total === 1 ? '' : 's'} compartido${res.total === 1 ? '' : 's'}` : '';
      renderGrid();
      loaded = true;
    } catch (err) {
      if (!loaded) toast(err.message);
    }
  }

  async function remove(p) {
    if (!confirm('¿Eliminar esta fotografía? Esta acción no se puede deshacer.')) return;
    try {
      await api(`/api/photos/${p.id}`, { method: 'DELETE', headers: { 'X-Owner-Token': token } });
      approved = approved.filter((x) => x.id !== p.id);
      mine = mine.filter((x) => x.id !== p.id);
      renderGrid();
      toast('Fotografía eliminada');
    } catch (err) {
      toast(err.message);
    }
  }

  more.addEventListener('click', () => load(false));

  // ───────── Diálogo de subida ─────────
  const dlg = $('#upload-dialog');
  const previews = $('#upload-previews');
  const consent = $('#upload-consent');
  const submit = $('#upload-submit');
  const errorEl = $('#upload-error');
  const statusEl = $('#upload-status');
  const progress = $('#upload-progress');
  const nameInput = $('#upload-name');
  let queue = [];
  let uploading = false;

  nameInput.value = store.get('xv_upload_name', '') || '';

  function syncSubmit() {
    submit.disabled = uploading || !queue.some((q) => q.state === 'ready') || !consent.checked;
  }

  function renderPreviews() {
    previews.replaceChildren(
      ...queue.map((q) => {
        const li = h('li', { class: `preview preview--${q.state}` }, h('img', { src: q.preview, alt: '' }));
        if (q.state === 'ready' && !uploading) {
          li.append(
            h(
              'button',
              {
                type: 'button',
                class: 'icon-btn preview__remove',
                'aria-label': 'Quitar fotografía',
                onclick: () => {
                  URL.revokeObjectURL(q.preview);
                  queue = queue.filter((x) => x !== q);
                  renderPreviews();
                },
              },
              icon('x'),
            ),
          );
        }
        if (q.state === 'uploading') li.append(h('span', { class: 'preview__state' }, 'Subiendo…'));
        if (q.state === 'done') li.append(h('span', { class: 'preview__state' }, icon('check')));
        if (q.state === 'error') li.append(h('span', { class: 'preview__state', title: q.error }, q.error));
        return li;
      }),
    );
    syncSubmit();
  }

  function addFiles(files) {
    errorEl.textContent = '';
    statusEl.textContent = '';
    queue = queue.filter((q) => q.state !== 'done');
    for (const file of files) {
      if (queue.length >= MAX_FILES) {
        errorEl.textContent = `Puedes enviar hasta ${MAX_FILES} fotografías a la vez.`;
        break;
      }
      if (!file.type.startsWith('image/') && !/\.(heic|heif)$/i.test(file.name)) {
        errorEl.textContent = `«${file.name}» no es una imagen.`;
        continue;
      }
      if (file.size > MAX_ORIGINAL_MB * 1024 * 1024) {
        errorEl.textContent = `«${file.name}» es demasiado pesada (máximo ${MAX_ORIGINAL_MB} MB).`;
        continue;
      }
      queue.push({ file, preview: URL.createObjectURL(file), state: 'ready' });
    }
    renderPreviews();
  }

  for (const id of ['#pick-gallery', '#pick-camera']) {
    const input = $(id);
    input.addEventListener('change', () => {
      addFiles([...input.files]);
      input.value = '';
    });
  }
  consent.addEventListener('change', syncSubmit);

  dlg.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => !uploading && dlg.close()));
  dlg.addEventListener('cancel', (e) => uploading && e.preventDefault());
  dlg.addEventListener('close', () => {
    queue.forEach((q) => URL.revokeObjectURL(q.preview));
    queue = [];
    renderPreviews();
    progress.hidden = true;
  });

  $('#share-photos').addEventListener('click', () => {
    errorEl.textContent = '';
    statusEl.textContent = '';
    dlg.showModal();
  });

  $('#upload-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!consent.checked) {
      errorEl.textContent = 'Necesitamos tu autorización para publicar las fotografías.';
      return;
    }
    const pending = queue.filter((q) => q.state === 'ready');
    if (!pending.length) return;
    uploading = true;
    errorEl.textContent = '';
    statusEl.textContent = '';
    progress.hidden = false;
    const bar = progress.firstElementChild;
    const name = nameInput.value.trim().slice(0, 60);
    store.set('xv_upload_name', name);
    let ok = 0;
    let failed = 0;

    for (let i = 0; i < pending.length; i++) {
      const q = pending[i];
      q.state = 'uploading';
      renderPreviews();
      try {
        const { full, thumb } = await optimize(q.file);
        const fd = new FormData();
        fd.append('consent', 'true');
        fd.append('name', name);
        fd.append('image', full, 'foto.jpg');
        fd.append('thumb', thumb, 'miniatura.jpg');
        const res = await uploadWithProgress('/api/photos' + app.simQuery(), fd, {
          headers: { 'X-Owner-Token': token },
          onProgress: (p) => (bar.style.width = `${((i + p) / pending.length) * 100}%`),
        });
        mine.unshift(res.photo);
        q.state = 'done';
        ok++;
      } catch (err) {
        q.state = 'error';
        q.error = err.status === 409 ? 'Repetida' : err.message?.includes('procesar') || err.name === 'EncodingError' ? 'Formato no compatible' : 'Error';
        failed++;
        if (!errorEl.textContent) errorEl.textContent = err.message || 'No pudimos procesar una de las imágenes.';
      }
      bar.style.width = `${((i + 1) / pending.length) * 100}%`;
      renderPreviews();
    }

    uploading = false;
    renderPreviews();
    renderGrid();
    if (ok) {
      statusEl.textContent =
        `¡Gracias! ${ok === 1 ? 'Tu fotografía se recibió' : `Se recibieron ${ok} fotografías`} y aparecerá${ok === 1 ? '' : 'n'} en la galería en cuanto sea${ok === 1 ? '' : 'n'} aprobada${ok === 1 ? '' : 's'}.`;
      toast('Fotografías enviadas ✦');
    }
    if (!failed) setTimeout(() => dlg.open && !uploading && dlg.close(), 2600);
  });

  // ───────── Estado según la fecha ─────────
  function apply(config, state) {
    const unlocked = state.galleryUnlocked;
    locked.hidden = unlocked;
    open.hidden = !unlocked;
    cta.hidden = !config.gallery.uploadsOpen;
    if (state.phase === 'after') $('#gallery-cta-text').textContent = '¿Te quedaste con alguna foto de la noche? Todavía puedes compartirla.';
    if (unlocked && !loaded) load();
    clearInterval(refreshTimer);
    if (unlocked && (state.phase === 'live' || state.phase === 'today')) {
      refreshTimer = setInterval(() => !document.hidden && !dlg.open && load(), 45_000);
    }
    $('#gallery-unlock-text').textContent =
      state.phase === 'pending'
        ? 'La galería se desbloqueará el día del evento, en cuanto la fecha esté confirmada.'
        : 'La galería se desbloqueará automáticamente el día del evento.';
  }

  function tick(state) {
    const el = $('#gallery-unlock-timer');
    if (state.galleryUnlocked || state.msToUnlock === null) {
      el.textContent = '';
      return;
    }
    const t = splitDuration(state.msToUnlock);
    el.textContent = t.d > 0 ? `${t.d} d · ${pad(t.h)} h · ${pad(t.m)} min` : `${pad(t.h)}:${pad(t.m)}:${pad(t.s)}`;
  }

  return { apply, tick };
}
