export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const bad = (message) => new HttpError(400, message);

export function str(value, { max = 500, required = false, name = 'Feld' } = {}) {
  if (value == null) value = '';
  if (typeof value !== 'string') throw bad(`${name}: Text erwartet`);
  value = value.trim();
  if (required && !value) throw bad(`${name} darf nicht leer sein`);
  if (value.length > max) throw bad(`${name} ist zu lang (max. ${max} Zeichen)`);
  return value;
}

export function int(value, { min = -Infinity, max = Infinity, name = 'Wert' } = {}) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isInteger(n)) throw bad(`${name}: ganze Zahl erwartet`);
  if (n < min || n > max) throw bad(`${name} liegt außerhalb des erlaubten Bereichs`);
  return n;
}

export function optInt(value, opts) {
  return value == null || value === '' ? null : int(value, opts);
}

export function isoDate(value, { name = 'Datum' } = {}) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw bad(`${name}: ungültiges Datum`);
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw bad(`${name}: ungültiges Datum`);
  }
  return value;
}

export function addDays(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Format an ISO date for an invoice in the invoice's language. */
export function formatDate(date, language = 'en') {
  const [y, m, d] = date.split('-').map(Number);
  if (language === 'de') return `${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${y}`;
  return `${MONTHS_EN[m - 1]} ${d}, ${y}`;
}

/** Hours as billed: minutes → hours rounded to 2 decimals. */
export function billedHours(minutes) {
  return Math.round((minutes / 60) * 100) / 100;
}

export function lineAmount(quantity, unitCents) {
  return Math.round(quantity * unitCents);
}

export function csvCell(value) {
  let s = value == null ? '' : String(value);
  // Neutralise spreadsheet formulas in exported free text.
  if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
