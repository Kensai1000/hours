const pad = (n) => String(n).padStart(2, '0');

export function isoDate(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function parseIso(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(s, n) {
  const d = parseIso(s);
  d.setDate(d.getDate() + n);
  return isoDate(d);
}
/** Monday of the week containing the given ISO date. */
export function weekStart(s = isoDate()) {
  const d = parseIso(s);
  return addDays(s, -((d.getDay() + 6) % 7));
}

const dayFmt = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
const dayYearFmt = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const shortFmt = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
const tinyFmt = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });
export const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
export const MONTHS_LONG = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

export function dayLabel(s) {
  const today = isoDate();
  if (s === today) return 'Heute';
  if (s === addDays(today, -1)) return 'Gestern';
  return (s.slice(0, 4) === today.slice(0, 4) ? dayFmt : dayYearFmt).format(parseIso(s));
}
export const shortDate = (s) => shortFmt.format(parseIso(s));
export const tinyDate = (s) => tinyFmt.format(parseIso(s));

/** 95 -> "1:35" */
export function hm(minutes) {
  const m = Math.round(minutes || 0);
  return `${Math.floor(m / 60)}:${pad(m % 60)}`;
}
/** 95 -> "1 Std 35 Min" */
export function hmWords(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} Std` : '', m ? `${m} Min` : ''].filter(Boolean).join(' ') || '0 Min';
}
export function clock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
export const money = (cents) => usd.format((cents || 0) / 100);
export const money0 = (cents) => usd0.format((cents || 0) / 100);
export const qty = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Parse what people type for a duration into minutes.
 * "1:30" · "1,5" · "1.5h" · "90m" · "1h 30m" · "45" (minutes) · "2" (hours, up to 8)
 */
export function parseDuration(input) {
  const s = String(input || '').trim().toLowerCase().replace(',', '.');
  if (!s) return null;
  let m;
  let minutes = null;
  if ((m = /^(\d{1,2}):(\d{1,2})$/.exec(s))) minutes = Number(m[1]) * 60 + Number(m[2]);
  else if ((m = /^(?:(\d+(?:\.\d+)?)\s*(?:h|std|st)\.?)?\s*(?:(\d+)\s*(?:m|min)\.?)?$/.exec(s)) && (m[1] || m[2])) {
    minutes = Math.round(Number(m[1] || 0) * 60) + Number(m[2] || 0);
  } else if (/^\d*\.\d+$/.test(s)) minutes = Math.round(parseFloat(s) * 60);
  else if (/^\d+$/.test(s)) minutes = Number(s) <= 8 ? Number(s) * 60 : Number(s);
  if (minutes == null || !Number.isFinite(minutes) || minutes < 1 || minutes > 1440) return null;
  return minutes;
}

/** "125" / "125.50" / "125,5" -> cents, or null */
export function parseMoney(input) {
  const s = String(input ?? '').trim().replace(/[$\s]/g, '').replace(',', '.');
  if (s === '' || !/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(parseFloat(s) * 100);
}
export const moneyInput = (cents) => (cents == null ? '' : (cents / 100).toFixed(2).replace(/\.00$/, ''));
