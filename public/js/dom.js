export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Crea elementos de forma segura (el texto siempre se inserta como textContent). */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
export function icon(name, cls = 'icon') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

export const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ───────── Formato de fechas (siempre en hora del centro de México) ─────────
export const TZ = 'America/Mexico_City';

export function formatLongDate(isoStr) {
  return new Intl.DateTimeFormat('es-MX', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(
    new Date(isoStr),
  );
}

export function formatTime(isoStr) {
  return new Intl.DateTimeFormat('es-MX', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true })
    .format(new Date(isoStr))
    .replace(/\s?a\.\s?m\./i, ' AM')
    .replace(/\s?p\.\s?m\./i, ' PM');
}

/** '13:00' → '1:00 PM' */
export function formatHHMM(hhmm) {
  if (!hhmm) return '';
  const [hRaw, m] = hhmm.split(':').map(Number);
  const suffix = hRaw >= 12 ? 'PM' : 'AM';
  const hr = hRaw % 12 || 12;
  return `${hr}:${String(m).padStart(2, '0')} ${suffix}`;
}

export const pad = (n) => String(n).padStart(2, '0');

export function splitDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return {
    d: Math.floor(total / 86400),
    h: Math.floor((total % 86400) / 3600),
    m: Math.floor((total % 3600) / 60),
    s: total % 60,
  };
}

// ───────── Avisos ─────────
let toastTimer;
export function toast(message, ms = 3200) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-visible'), ms);
}

// ───────── Almacenamiento local tolerante a fallos ─────────
export const store = {
  get(key, fallback = null) {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* modo privado o almacenamiento bloqueado */
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignorar */
    }
  },
};

/** Muestra errores de validación junto a cada campo. */
export function setFieldError(form, field, message) {
  const input = form.elements[field];
  const errorEl = form.querySelector(`#${form.id.replace('-form', '')}-${field}-error`);
  const wrapper = (input instanceof RadioNodeList ? input[0] : input)?.closest('.field');
  if (wrapper) wrapper.classList.toggle('has-error', !!message);
  if (errorEl) errorEl.textContent = message || '';
  if (input && !(input instanceof RadioNodeList)) input.setAttribute('aria-invalid', message ? 'true' : 'false');
}

/** Borra el error de un campo en cuanto la persona lo corrige. */
export function liveClearErrors(form) {
  form.addEventListener('input', (e) => {
    const name = e.target.name;
    if (name && e.target.closest('.has-error')) setFieldError(form, name, '');
  });
}

export function clearErrors(form) {
  form.querySelectorAll('.field__error, .form__error').forEach((el) => (el.textContent = ''));
  form.querySelectorAll('.has-error').forEach((el) => el.classList.remove('has-error'));
  form.querySelectorAll('[aria-invalid]').forEach((el) => el.setAttribute('aria-invalid', 'false'));
}

export function setBusy(button, busy, busyText = 'Enviando…') {
  const label = button.querySelector('span') || button;
  if (busy) {
    button.dataset.label = label.textContent;
    label.textContent = busyText;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
  } else {
    if (button.dataset.label) label.textContent = button.dataset.label;
    button.disabled = false;
    button.removeAttribute('aria-busy');
  }
}
