import { $, h, prefersReducedMotion } from './dom.js';
import { getLightbox } from './gallery.js';

/**
 * «Así llega Ámbar a sus XV»: fotos de chiquita a grande en tarjetas tipo polaroid.
 * Las imágenes viven en /assets/ambar (optimizadas y sin metadatos).
 */
const PHOTOS = [
  { file: 'ambar-01', w: 1045, h: 1400, caption: 'El comienzo', pos: '50% 35%' },
  { file: 'ambar-02', w: 640, h: 480, pos: '58% 40%' },
  { file: 'ambar-03', w: 1400, h: 1400, pos: '60% 30%' },
  { file: 'ambar-04', w: 480, h: 640, caption: 'Creciendo', pos: '50% 40%' },
  { file: 'ambar-05', w: 722, h: 1280, pos: '50% 25%' },
  { file: 'ambar-06', w: 330, h: 640, pos: '50% 30%' },
  { file: 'ambar-07', w: 1280, h: 720, caption: 'Hoy', pos: '52% 30%' },
  { file: 'ambar-08', w: 1391, h: 1400, caption: 'Lista para mis XV', pos: '50% 35%' },
];

export function initMemories() {
  const section = $('#ambar');
  const track = $('#memories-track');
  const items = PHOTOS.map((p, i) => ({
    url: `/assets/ambar/${p.file}.jpg`,
    alt: `Ámbar, fotografía ${i + 1} de ${PHOTOS.length}`,
    caption: p.caption ? `✦ ${p.caption}` : '',
  }));

  track.replaceChildren(
    ...PHOTOS.map((p, i) =>
      h(
        'li',
        { class: 'memory' },
        h(
          'button',
          {
            type: 'button',
            class: 'memory__frame',
            'aria-label': `Ver fotografía ${i + 1} de ${PHOTOS.length} en pantalla completa`,
            onclick: () => getLightbox().open(items, i),
          },
          h('img', {
            src: `/assets/ambar/${p.file}_t.jpg`,
            alt: items[i].alt,
            loading: 'lazy',
            decoding: 'async',
            width: p.w,
            height: p.h,
            style: { objectPosition: p.pos || '50% 50%' },
          }),
          h('span', { class: 'memory__caption' }, p.caption || ' '),
        ),
      ),
    ),
    h(
      'li',
      { class: 'memory memory--end', 'aria-hidden': 'true' },
      h('div', { class: 'memory__end' }, h('span', { class: 'memory__end-star' }, '✦'), h('span', { class: 'script' }, '…y esta noche,'), h('span', {}, 'una estrella más brilla')),
    ),
  );

  // Flechas (escritorio): desplazan una tarjeta a la vez
  const step = (dir) => {
    const card = track.querySelector('.memory');
    const amount = card ? card.getBoundingClientRect().width + 20 : 280;
    track.scrollBy({ left: dir * amount, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  };
  section.querySelector('.memories__prev').addEventListener('click', () => step(-1));
  section.querySelector('.memories__next').addEventListener('click', () => step(1));

  const syncNav = () => {
    const max = track.scrollWidth - track.clientWidth - 4;
    section.querySelector('.memories__prev').disabled = track.scrollLeft <= 4;
    section.querySelector('.memories__next').disabled = track.scrollLeft >= max;
  };
  track.addEventListener('scroll', () => requestAnimationFrame(syncNav), { passive: true });
  window.addEventListener('resize', syncNav);

  return {
    apply(config) {
      section.hidden = config?.memories === false;
      if (!section.hidden) requestAnimationFrame(syncNav);
    },
  };
}
