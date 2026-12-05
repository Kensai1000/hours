import { useState, useEffect } from './lib.js';

/** Tiny global store: one state object, subscribers re-render on change. */
const listeners = new Set();
export const state = {
  auth: null, // null = unknown, true/false
  authDisabled: false,
  authMode: 'password', // 'password' | 'access' | 'none'
  email: null,
  ready: false,
  businesses: [],
  clients: [],
  tasks: [],
  client_rates: [],
  timer: null,
  settings: { timer_rounding: 0 },
  clockSkew: 0, // server time - local time (ms)
  rev: 0, // bumped whenever entries/invoices change so views reload
  summary: null,
  summaryYear: new Date().getFullYear(),
  toasts: [],
};

export function set(patch) {
  Object.assign(state, typeof patch === 'function' ? patch(state) : patch);
  listeners.forEach((fn) => fn());
}
export const bump = () => set({ rev: state.rev + 1 });

export function useStore() {
  const [, force] = useState(0);
  useEffect(() => {
    const fn = () => force((n) => n + 1);
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, []);
  return state;
}

let toastId = 0;
export function toast(message, kind = 'ok') {
  const id = ++toastId;
  set({ toasts: [...state.toasts, { id, message, kind }] });
  setTimeout(() => set({ toasts: state.toasts.filter((t) => t.id !== id) }), kind === 'err' ? 5500 : 2800);
}

export class ApiError extends Error {}

export async function api(method, path, body) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
      redirect: 'manual',
    });
  } catch {
    throw new ApiError('Keine Verbindung zum Server');
  }
  // The API never redirects: a redirect means Cloudflare Access wants a fresh sign-in.
  if (res.type === 'opaqueredirect') {
    set({ auth: false, authMode: 'access' });
    throw new ApiError('Bitte neu anmelden');
  }
  if (res.status === 401 && path !== '/api/login') {
    // Only the Access gate answers 401 on the otherwise open session endpoint.
    set(path === '/api/session' ? { auth: false, authMode: 'access' } : { auth: false });
    throw new ApiError('Bitte neu anmelden');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || `Fehler ${res.status}`);
  return data;
}

/** Run an action and surface failures as a toast. Returns undefined on failure. */
export async function attempt(fn, success) {
  try {
    const result = await fn();
    if (success) toast(success);
    return result;
  } catch (err) {
    toast(err.message || 'Etwas ist schiefgelaufen', 'err');
    return undefined;
  }
}

export async function loadBootstrap() {
  const data = await api('GET', '/api/bootstrap');
  set({
    ...data,
    clockSkew: new Date(data.server_time).getTime() - Date.now(),
    ready: true,
  });
}

export const byId = (list, id) => list.find((x) => x.id === id);
export const active = (list, keepId) => list.filter((x) => !x.archived || x.id === keepId);

/** Effective hourly rate for a client/task pair (client override wins). */
export function rateFor(clientId, taskId) {
  const override = state.client_rates.find((r) => r.client_id === clientId && r.task_id === taskId);
  if (override) return override.rate_cents;
  return byId(state.tasks, taskId)?.rate_cents ?? 0;
}

export function remember(key, value) {
  try {
    if (value === undefined) return JSON.parse(localStorage.getItem(`sw-${key}`));
    localStorage.setItem(`sw-${key}`, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
  return value;
}

export async function loadSummary(year = state.summaryYear) {
  const { isoDate, weekStart } = await import('./format.js');
  const today = isoDate();
  const summary = await api('GET', `/api/summary?year=${year}&today=${today}&week_start=${weekStart(today)}`);
  set({ summary, summaryYear: year });
}
