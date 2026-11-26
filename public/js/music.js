/**
 * Música de la invitación. Empieza al tocar «Abrir invitación» (nunca antes de una interacción).
 * - Si se configuró un archivo (musicUrl), se usa <audio> en bucle.
 * - Si no, se genera en el navegador una pieza ambiental original ("caja de música
 *   estelar") con Web Audio: acordes suaves + destellos tipo campanita. Sin licencias.
 */
export function createMusic(musicUrl) {
  let playing = false;
  let audioEl = null;
  let engine = null;

  async function play() {
    playing = true; // se marca de inmediato para que un segundo toque la detenga
    try {
      if (musicUrl) {
        if (!audioEl) {
          audioEl = new Audio(musicUrl);
          audioEl.loop = true;
          audioEl.preload = 'auto';
          audioEl.volume = 0.55;
        }
        await audioEl.play();
      } else {
        engine ||= createStarlightEngine();
        await engine.start();
      }
    } catch (err) {
      playing = false;
      throw err;
    }
  }

  function pause() {
    audioEl?.pause();
    engine?.stop();
    playing = false;
  }

  return {
    get playing() {
      return playing;
    },
    async toggle() {
      if (playing) pause();
      else await play();
      return playing;
    },
    play,
    pause,
  };
}

function createStarlightEngine() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) throw new Error('Web Audio no disponible');
  const ctx = new AC();
  const master = ctx.createGain();
  master.gain.value = 0;
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp).connect(ctx.destination);

  // Reverberación sintética (ruido con caída exponencial)
  const reverb = ctx.createConvolver();
  const len = ctx.sampleRate * 4.5;
  const impulse = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
  }
  reverb.buffer = impulse;
  const wet = ctx.createGain();
  wet.gain.value = 0.55;
  reverb.connect(wet).connect(master);
  const dry = ctx.createGain();
  dry.gain.value = 0.5;
  dry.connect(master);

  const padFilter = ctx.createBiquadFilter();
  padFilter.type = 'lowpass';
  padFilter.frequency.value = 1100;
  padFilter.Q.value = 0.4;
  padFilter.connect(dry);
  padFilter.connect(reverb);

  const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
  // Progresión en Re mayor: Dmaj9 – Bm9 – Gmaj7 – A6sus
  const CHORDS = [
    [50, 57, 61, 64, 66],
    [47, 54, 57, 61, 62],
    [43, 50, 54, 57, 62],
    [45, 52, 57, 59, 64],
  ];
  const BELLS = [74, 76, 78, 81, 83, 86, 88, 90]; // pentatónica aguda
  const CHORD_SEC = 8;

  let timer = null;
  let chordIdx = 0;
  let nextChordAt = 0;
  let nextBellAt = 0;

  function pad(notes, t) {
    for (const n of notes) {
      for (const detune of [-6, 6]) {
        const osc = ctx.createOscillator();
        osc.type = n < 55 ? 'sine' : 'triangle';
        osc.frequency.value = midi(n);
        osc.detune.value = detune;
        const g = ctx.createGain();
        const peak = n < 55 ? 0.06 : 0.028;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(peak, t + 2.6);
        g.gain.setValueAtTime(peak, t + CHORD_SEC - 1);
        g.gain.exponentialRampToValueAtTime(0.0001, t + CHORD_SEC + 2.5);
        osc.connect(g).connect(padFilter);
        osc.start(t);
        osc.stop(t + CHORD_SEC + 2.6);
      }
    }
  }

  function bell(t) {
    const n = BELLS[(Math.random() * BELLS.length) | 0];
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = midi(n);
    const over = ctx.createOscillator();
    over.type = 'sine';
    over.frequency.value = midi(n) * 2.01;
    const g = ctx.createGain();
    const g2 = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 2.8);
    g2.gain.value = 0.25;
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pan) pan.pan.value = Math.random() * 1.4 - 0.7;
    osc.connect(g);
    over.connect(g2).connect(g);
    const out = pan ? g.connect(pan) : g;
    out.connect(reverb);
    out.connect(dry);
    osc.start(t);
    over.start(t);
    osc.stop(t + 3);
    over.stop(t + 3);
  }

  function schedule() {
    const now = ctx.currentTime;
    while (nextChordAt < now + 1) {
      pad(CHORDS[chordIdx % CHORDS.length], nextChordAt);
      chordIdx++;
      nextChordAt += CHORD_SEC;
    }
    while (nextBellAt < now + 1) {
      bell(nextBellAt);
      nextBellAt += 0.9 + Math.random() * 2.6;
    }
  }

  return {
    async start() {
      await ctx.resume();
      const now = ctx.currentTime;
      nextChordAt = Math.max(nextChordAt, now + 0.05);
      nextBellAt = Math.max(nextBellAt, now + 1.2);
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(master.gain.value, now);
      master.gain.linearRampToValueAtTime(0.85, now + 2.5);
      schedule();
      clearInterval(timer);
      timer = setInterval(schedule, 400);
    },
    stop() {
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(master.gain.value, now);
      master.gain.linearRampToValueAtTime(0, now + 0.8);
      clearInterval(timer);
      setTimeout(() => {
        if (master.gain.value < 0.01) ctx.suspend();
      }, 900);
    },
  };
}
