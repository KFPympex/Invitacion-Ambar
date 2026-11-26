/**
 * Lógica compartida (navegador + servidor) para saber en qué momento del evento estamos.
 *
 *  pending → aún no se configura la fecha
 *  before  → antes del día del evento
 *  today   → ya es el día del evento, pero aún no empieza la ceremonia
 *  live    → el evento está en curso ("¡La noche ha llegado!")
 *  after   → el evento terminó (agradecimiento + galería de recuerdos)
 */
export function computeState(times, now) {
  if (!times || !times.eventStart) {
    return { phase: 'pending', galleryUnlocked: false, msToStart: null, msToUnlock: null };
  }
  const start = Date.parse(times.eventStart);
  const end = Date.parse(times.eventEnd);
  const unlock = Date.parse(times.galleryUnlockAt);
  const dayStart = Date.parse(times.dayStart);

  let phase;
  if (now >= end) phase = 'after';
  else if (now >= start) phase = 'live';
  else if (now >= dayStart) phase = 'today';
  else phase = 'before';

  return {
    phase,
    galleryUnlocked: now >= unlock,
    msToStart: Math.max(0, start - now),
    msToUnlock: Math.max(0, unlock - now),
  };
}

/** Momento simulado para vista previa del panel de administración. */
export function simulatedNow(times, sim) {
  if (!times || !times.eventStart) return null;
  const start = Date.parse(times.eventStart);
  const end = Date.parse(times.eventEnd);
  const dayStart = Date.parse(times.dayStart);
  switch (sim) {
    case 'before': return dayStart - 3 * 86400e3 - 4 * 3600e3 - 17 * 60e3;
    case 'today': return dayStart + Math.floor((start - dayStart) / 2);
    case 'live': return start + 60e3;
    case 'after': return end + 60e3;
    default: return null;
  }
}
