import { icon, prefersReducedMotion } from './dom.js';

/**
 * Lluvia de estrellas plateadas que brotan desde un elemento (o un punto x/y).
 * Usa Web Animations API; se omite con "reducir movimiento".
 */
export function starBurst(origin, { count = 22, spread = 160 } = {}) {
  if (prefersReducedMotion() || !origin) return;
  let x, y;
  if (origin instanceof Element) {
    const r = origin.getBoundingClientRect();
    x = r.left + r.width / 2;
    y = r.top + r.height / 2;
  } else ({ x, y } = origin);

  for (let i = 0; i < count; i++) {
    const star = icon('sparkle', 'burst-star');
    star.style.left = `${x}px`;
    star.style.top = `${y}px`;
    document.body.append(star);
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.5;
    const dist = spread * (0.45 + Math.random() * 0.75);
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist - 40;
    const scale = 0.5 + Math.random() * 0.9;
    const anim = star.animate(
      [
        { transform: 'translate(0, 0) scale(0) rotate(0deg)', opacity: 1 },
        { transform: `translate(${dx * 0.7}px, ${dy * 0.7}px) scale(${scale}) rotate(90deg)`, opacity: 1, offset: 0.55 },
        { transform: `translate(${dx}px, ${dy + 60}px) scale(${scale * 0.4}) rotate(160deg)`, opacity: 0 },
      ],
      { duration: 1100 + Math.random() * 700, easing: 'cubic-bezier(.2,.7,.2,1)' },
    );
    anim.onfinish = () => star.remove();
  }
}
