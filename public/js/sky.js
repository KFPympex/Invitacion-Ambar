/**
 * Cielo nocturno animado en <canvas>: estrellas con centelleo, polvo estelar en
 * movimiento lento y estrellas fugaces ocasionales. Se pausa con la pestaña oculta
 * y respeta "reducir movimiento".
 */
export function startSky(canvas, { reducedMotion = false } = {}) {
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) return { shootingStar() {} };
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let w = 0, h = 0, stars = [], dust = [], meteors = [], raf = 0, last = 0, nextMeteor = 3000;

  const TINTS = ['255,255,255', '220,232,245', '200,222,240', '235,240,250'];

  function resize() {
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.min(380, Math.floor((w * h) / 4200));
    stars = Array.from({ length: count }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: Math.random() < 0.08 ? 1.3 + Math.random() * 0.9 : 0.35 + Math.random() * 0.8,
      a: 0.35 + Math.random() * 0.65,
      tw: 0.6 + Math.random() * 2.2,
      ph: Math.random() * Math.PI * 2,
      tint: TINTS[(Math.random() * TINTS.length) | 0],
    }));
    dust = Array.from({ length: Math.min(60, Math.floor(w / 18)) }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: 0.6 + Math.random() * 1.4,
      vx: (Math.random() - 0.5) * 0.012,
      vy: -0.004 - Math.random() * 0.012,
      a: 0.08 + Math.random() * 0.22,
    }));
    if (reducedMotion) draw(0);
  }

  function spawnMeteor() {
    const fromLeft = Math.random() < 0.5;
    meteors.push({
      x: fromLeft ? Math.random() * w * 0.5 : w * 0.5 + Math.random() * w * 0.5,
      y: Math.random() * h * 0.35,
      vx: (fromLeft ? 1 : -1) * (0.55 + Math.random() * 0.35),
      vy: 0.22 + Math.random() * 0.18,
      life: 0,
      max: 900 + Math.random() * 500,
    });
  }

  function draw(t) {
    ctx.clearRect(0, 0, w, h);
    for (const s of stars) {
      const tw = reducedMotion ? 1 : 0.55 + 0.45 * Math.sin(t * 0.001 * s.tw + s.ph);
      const alpha = s.a * tw;
      ctx.fillStyle = `rgba(${s.tint},${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
      if (s.r > 1.3) {
        // destello en cruz para las estrellas más brillantes
        ctx.strokeStyle = `rgba(${s.tint},${(alpha * 0.35).toFixed(3)})`;
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.moveTo(s.x - s.r * 4, s.y); ctx.lineTo(s.x + s.r * 4, s.y);
        ctx.moveTo(s.x, s.y - s.r * 4); ctx.lineTo(s.x, s.y + s.r * 4);
        ctx.stroke();
      }
    }
    for (const d of dust) {
      ctx.fillStyle = `rgba(190,215,235,${d.a})`;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const m of meteors) {
      const p = m.life / m.max;
      const alpha = p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85;
      const tail = 90;
      const grad = ctx.createLinearGradient(m.x, m.y, m.x - m.vx * tail, m.y - m.vy * tail);
      grad.addColorStop(0, `rgba(255,255,255,${(alpha * 0.9).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(m.x, m.y);
      ctx.lineTo(m.x - m.vx * tail, m.y - m.vy * tail);
      ctx.stroke();
    }
  }

  function step(t) {
    const dt = Math.min(64, t - (last || t));
    last = t;
    for (const d of dust) {
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (d.y < -5) { d.y = h + 5; d.x = Math.random() * w; }
      if (d.x < -5) d.x = w + 5; else if (d.x > w + 5) d.x = -5;
    }
    nextMeteor -= dt;
    if (nextMeteor <= 0) {
      spawnMeteor();
      nextMeteor = 5000 + Math.random() * 9000;
    }
    meteors = meteors.filter((m) => {
      m.life += dt;
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      return m.life < m.max;
    });
    draw(t);
    raf = requestAnimationFrame(step);
  }

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 150);
  });
  resize();

  const api = {
    /** Estrella fugaz a pedido (detalle escondido al tocar el monograma). */
    shootingStar() {
      if (reducedMotion) return;
      spawnMeteor();
      if (Math.random() < 0.6) setTimeout(spawnMeteor, 350);
    },
  };

  if (reducedMotion) return api;
  raf = requestAnimationFrame(step);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelAnimationFrame(raf);
    else {
      last = 0;
      raf = requestAnimationFrame(step);
    }
  });
  return api;
}
