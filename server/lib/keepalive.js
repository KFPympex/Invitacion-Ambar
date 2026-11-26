/**
 * Mantiene despierto el servidor en el plan gratuito de Render.
 *
 * Render apaga el servicio tras 15 minutos sin visitas y la siguiente persona
 * espera ~1 minuto a que vuelva a encender. Mientras el servidor está encendido,
 * se visita a sí mismo por su dirección pública cada ~10 minutos; esa visita
 * entra por el proxy de Render y cuenta como tráfico, así que nunca se duerme.
 * (Al reiniciarse por un despliegue, arranca encendido y retoma el ciclo.)
 */
export function startKeepAlive({
  url,
  intervalMs = 10 * 60 * 1000,
  jitterMs = 45 * 1000,
  timeoutMs = 20 * 1000,
  fetchImpl = globalThis.fetch,
  logger = console,
} = {}) {
  if (!url) return { stop() {} };
  const target = `${url.replace(/\/+$/, '')}/healthz`;
  let timer = null;
  let failures = 0;
  let stopped = false;

  async function ping() {
    try {
      const res = await fetchImpl(target, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'User-Agent': 'invitacion-keepalive', 'Cache-Control': 'no-cache' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (failures) logger.log?.('[keep-alive] recuperado');
      failures = 0;
    } catch (err) {
      failures += 1;
      if (failures === 1 || failures % 6 === 0) logger.warn?.(`[keep-alive] no respondió (${failures}): ${err.message}`);
    }
  }

  function schedule() {
    if (stopped) return;
    const delay = intervalMs + Math.round((Math.random() * 2 - 1) * jitterMs);
    timer = setTimeout(async () => {
      await ping();
      schedule();
    }, Math.max(1000, delay));
    timer.unref?.();
  }

  schedule();
  logger.log?.(`[keep-alive] activo: visita ${target} cada ~${Math.round(intervalMs / 60000)} min`);
  return {
    ping,
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
