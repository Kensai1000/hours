import { html, useEffect, useState, useRef } from './lib.js';
import { state, set, api, attempt, active, useStore } from './store.js';
import { parseMoney, money } from './format.js';

const ICONS = {
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  play: '<path d="M7 4.5v15l13-7.500z"/>',
  stop: '<rect x="5.5" y="5.5" width="13" height="13" rx="2.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>',
  cash: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6.5 9.500v.01M17.5 14.500v.01"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.700-6 6-6s6 2.700 6 6M16 5.200a3.200 3.200 0 0 1 0 5.600M18 14.300c1.800.9 3 2.900 3 5.700"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.2"/>',
  building: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M9 8h1.500M13.500 8H15M9 12h1.500M13.500 12H15M10 21v-4h4v4"/>',
  settings: '<path d="M4 7h9M19 7h1M4 17h3M13 17h7"/><circle cx="16" cy="7" r="2.500"/><circle cx="10" cy="17" r="2.500"/>',
  search: '<circle cx="11" cy="11" r="6.500"/><path d="m20 20-4.200-4.200"/>',
  check: '<path d="m5 12.500 4.500 4.500L19 7.500"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  left: '<path d="m15 6-6 6 6 6"/>',
  download: '<path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/>',
  upload: '<path d="M12 15V4m0 0-4 4m4-4 4 4M5 20h14"/>',
  printer: '<path d="M7 8V4h10v4M7 17H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="7" y="14" width="10" height="6" rx="1"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16zM13.500 6.500l4 4"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.900 4.900l1.400 1.400M17.700 17.700l1.400 1.400M2 12h2M20 12h2M4.900 19.100l1.400-1.400M17.700 6.300l1.400-1.400"/>',
  moon: '<path d="M20 14.500A8.500 8.500 0 0 1 9.500 4 8.500 8.500 0 1 0 20 14.500z"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l4-4-4-4M14 12H4"/>',
  undo: '<path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3"/>',
  send: '<path d="m4 12 16-8-6 16-3-7z"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="m5.700 5.700 12.600 12.600"/>',
};

export function Icon({ name }) {
  return html`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML=${{ __html: ICONS[name] || '' }} />`;
}

export function Modal({ title, onClose, children, footer, narrow, onSubmit }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const submit = (e) => {
    e.preventDefault();
    onSubmit?.();
  };
  return html`
    <div class="overlay no-print" onMouseDown=${(e) => e.target === e.currentTarget && onClose()}>
      <form class=${`modal ${narrow ? 'narrow' : ''}`} onSubmit=${submit} role="dialog" aria-modal="true" aria-label=${title}>
        <div class="modal-head">
          <h2>${title}</h2>
          <span class="spacer"></span>
          <button type="button" class="btn ghost sm icon-only" onClick=${onClose} aria-label="Schließen"><${Icon} name="x" /></button>
        </div>
        <div class="modal-body">${children}</div>
        <div class="modal-foot">${footer}</div>
      </form>
    </div>`;
}

// ---- promise-based confirm dialog --------------------------------------
let openConfirm = null;
export function confirmDialog(options) {
  return new Promise((resolve) => openConfirm?.({ ...options, resolve }));
}

export function Dialogs() {
  const s = useStore();
  const [dialog, setDialog] = useState(null);
  useEffect(() => {
    openConfirm = setDialog;
    return () => { openConfirm = null; };
  }, []);
  const close = (answer) => {
    dialog.resolve(answer);
    setDialog(null);
  };
  return html`
    ${dialog && html`
      <${Modal} narrow title=${dialog.title} onClose=${() => close(false)} onSubmit=${() => close(true)}
        footer=${html`
          <button type="button" class="btn ghost" onClick=${() => close(false)}>Abbrechen</button>
          <button type="submit" class=${`btn ${dialog.danger ? 'danger' : 'primary'}`} autofocus>${dialog.confirm || 'OK'}</button>`}>
        <p style="color:var(--ink-2)">${dialog.text}</p>
      <//>`}
    <div class="toasts" aria-live="polite">
      ${s.toasts.map((t) => html`<div key=${t.id} class=${`toast ${t.kind === 'err' ? 'err' : ''}`}>
        <${Icon} name=${t.kind === 'err' ? 'ban' : 'check'} />${t.message}
      </div>`)}
    </div>`;
}

export function Field({ label, hint, cls = '', children }) {
  return html`<label class=${`field ${cls}`}><span>${label}</span>${children}${hint && html`<small>${hint}</small>`}</label>`;
}

/** Dollar amount input bound to integer cents (null when empty). */
export function MoneyInput({ value, onChange, placeholder, autofocus }) {
  const [text, setText] = useState(value == null ? '' : (value / 100).toFixed(2));
  const last = useRef(value);
  if (last.current !== value && parseMoney(text) !== value) {
    last.current = value;
    setText(value == null ? '' : (value / 100).toFixed(2));
  }
  const invalid = text.trim() !== '' && parseMoney(text) == null;
  return html`
    <div class="input-affix">
      <i>$</i>
      <input class=${`input num ${invalid ? 'invalid' : ''}`} inputmode="decimal" value=${text} placeholder=${placeholder || '0.00'}
        autofocus=${autofocus}
        onInput=${(e) => {
          setText(e.target.value);
          const cents = parseMoney(e.target.value);
          last.current = cents;
          onChange(e.target.value.trim() === '' ? null : cents ?? value);
        }}
        onBlur=${() => { const c = parseMoney(text); if (c != null) setText((c / 100).toFixed(2)); }} />
    </div>`;
}

const NEW = '__new__';

/** Client dropdown with inline "new client" creation. */
export function ClientSelect({ value, onChange, placeholder = 'Kunde', cls = '' }) {
  const s = useStore();
  const [creating, setCreating] = useState(false);
  return html`
    <select class=${`select ${cls}`} value=${value ?? ''} aria-label="Kunde"
      onChange=${(e) => (e.target.value === NEW ? (e.target.value = value ?? '', setCreating(true)) : onChange(e.target.value ? Number(e.target.value) : null))}>
      <option value="">${placeholder}</option>
      ${active(s.clients, value).map((c) => html`<option key=${c.id} value=${c.id}>${c.name}</option>`)}
      <option value=${NEW}>+ Neuer Kunde …</option>
    </select>
    ${creating && html`<${QuickClient} onClose=${() => setCreating(false)} onCreated=${(c) => { setCreating(false); onChange(c.id); }} />`}`;
}

function QuickClient({ onClose, onCreated }) {
  const [name, setName] = useState('');
  const save = async () => {
    const business = active(state.businesses).length === 1 ? active(state.businesses)[0].id : null;
    const res = await attempt(() => api('POST', '/api/clients', { name, business_id: business }), 'Kunde angelegt');
    if (!res) return;
    set({ clients: [...state.clients, res.client].sort(byName) });
    onCreated(res.client);
  };
  return html`
    <${Modal} narrow title="Neuer Kunde" onClose=${onClose} onSubmit=${save}
      footer=${html`<button type="button" class="btn ghost" onClick=${onClose}>Abbrechen</button>
        <button class="btn primary" disabled=${!name.trim()}>Anlegen</button>`}>
      <${Field} label="Name">
        <input class="input" value=${name} onInput=${(e) => setName(e.target.value)} autofocus placeholder="z. B. Soul Light Rising LLC" />
      <//>
      <small class="muted">Adresse, E-Mail und eigene Stundensätze kannst du später unter „Kunden“ ergänzen.</small>
    <//>`;
}

/** Task dropdown with inline "new task" creation (name + hourly rate). */
export function TaskSelect({ value, onChange, placeholder = 'Aufgabe', cls = '' }) {
  const s = useStore();
  const [creating, setCreating] = useState(false);
  return html`
    <select class=${`select ${cls}`} value=${value ?? ''} aria-label="Aufgabe"
      onChange=${(e) => (e.target.value === NEW ? (e.target.value = value ?? '', setCreating(true)) : onChange(e.target.value ? Number(e.target.value) : null))}>
      <option value="">${placeholder}</option>
      ${active(s.tasks, value).map((t) => html`<option key=${t.id} value=${t.id}>${t.name}</option>`)}
      <option value=${NEW}>+ Neue Aufgabe …</option>
    </select>
    ${creating && html`<${QuickTask} onClose=${() => setCreating(false)} onCreated=${(t) => { setCreating(false); onChange(t.id); }} />`}`;
}

function QuickTask({ onClose, onCreated }) {
  const [name, setName] = useState('');
  const [rate, setRate] = useState(null);
  const save = async () => {
    const task = await attempt(() => api('POST', '/api/tasks', { name, rate_cents: rate ?? 0 }), 'Aufgabe angelegt');
    if (!task) return;
    set({ tasks: [...state.tasks, task].sort(byName) });
    onCreated(task);
  };
  return html`
    <${Modal} narrow title="Neue Aufgabe" onClose=${onClose} onSubmit=${save}
      footer=${html`<button type="button" class="btn ghost" onClick=${onClose}>Abbrechen</button>
        <button class="btn primary" disabled=${!name.trim()}>Anlegen</button>`}>
      <${Field} label="Name">
        <input class="input" value=${name} onInput=${(e) => setName(e.target.value)} autofocus placeholder="z. B. Projektmanagement" />
      <//>
      <${Field} label="Stundensatz (USD)" hint=${rate ? `${money(rate)} pro Stunde` : 'Kann je Kunde überschrieben werden.'}>
        <${MoneyInput} value=${rate} onChange=${setRate} />
      <//>
    <//>`;
}

export const byName = (a, b) => a.archived - b.archived || a.name.localeCompare(b.name, 'de', { sensitivity: 'base' });

export function BusinessSelect({ value, onChange, placeholder = 'Keine Firma', cls = '' }) {
  const s = useStore();
  return html`
    <select class=${`select ${cls}`} value=${value ?? ''} aria-label="Firma"
      onChange=${(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">${placeholder}</option>
      ${active(s.businesses, value).map((b) => html`<option key=${b.id} value=${b.id}>${b.name}</option>`)}
    </select>`;
}

export function Empty({ icon = 'clock', title, children }) {
  return html`<div class="empty"><${Icon} name=${icon} /><b>${title}</b><div>${children}</div></div>`;
}

export const STATUS_LABEL = { open: 'Offen', sent: 'Versendet', paid: 'Bezahlt', void: 'Storniert' };
export function InvoiceBadge({ invoice, today }) {
  const overdue = (invoice.status === 'open' || invoice.status === 'sent') && invoice.due_date < today;
  if (overdue) return html`<span class="badge overdue">Überfällig</span>`;
  return html`<span class=${`badge ${invoice.status}`}>${STATUS_LABEL[invoice.status]}</span>`;
}
