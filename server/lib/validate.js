export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** Limpia texto: quita caracteres de control, normaliza espacios y Unicode. */
export function cleanText(value, { max = 200, multiline = false } = {}) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  let s = value.normalize('NFC');
  s = multiline
    ? s.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').replace(/\n{3,}/g, '\n\n')
    : s.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ');
  s = s.trim();
  if (s.length > max) return null;
  return s;
}

/** Clave normalizada para detectar duplicados ("José  López" == "jose lopez"). */
export function normalizeKey(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñ]+/g, ' ')
    .trim();
}

export function requireText(body, field, label, { min = 1, max = 120, multiline = false, optional = false } = {}) {
  const v = cleanText(body?.[field], { max, multiline });
  if (v === null) throw new HttpError(400, `${label}: máximo ${max} caracteres.`, { field });
  if (!v && optional) return '';
  if (v.length < min) throw new HttpError(400, `${label} es obligatorio.`, { field });
  return v;
}

export function csvEscape(value) {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // evita inyección de fórmulas en Excel
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers, rows) {
  const lines = [headers.map(csvEscape).join(',')];
  for (const r of rows) lines.push(r.map(csvEscape).join(','));
  return '﻿' + lines.join('\r\n');
}
