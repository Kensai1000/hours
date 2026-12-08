import { html, useState } from '../lib.js';
import { state, set, api, attempt, bump, useStore, byId } from '../store.js';
import { money } from '../format.js';
import { Icon, Field, Empty, Modal, MoneyInput, BusinessSelect, byName, confirmDialog } from '../ui.js';

const upsert = (list, item) => [...list.filter((x) => x.id !== item.id), item].sort(byName);

function ArchiveToggle({ value, onChange }) {
  return html`<label class="check"><input type="checkbox" checked=${Boolean(value)} onChange=${(e) => onChange(e.target.checked ? 1 : 0)} />Archiviert (nicht mehr zur Auswahl anbieten)</label>`;
}

function Footer({ onClose, onDelete, isNew, disabled }) {
  return html`
    ${!isNew && html`<button type="button" class="btn ghost danger" onClick=${onDelete}><${Icon} name="trash" />Löschen</button>`}
    <span class="spacer"></span>
    <button type="button" class="btn ghost" onClick=${onClose}>Abbrechen</button>
    <button class="btn primary" disabled=${disabled}>${isNew ? 'Anlegen' : 'Speichern'}</button>`;
}

// ------------------------------------------------------------------ clients
function ClientEditor({ client, onClose }) {
  const s = useStore();
  const isNew = !client.id;
  const [f, setF] = useState({ name: '', email: '', address: '', notes: '', business_id: null, language: 'en', archived: 0, ...client });
  const [rates, setRates] = useState(() => Object.fromEntries(s.client_rates.filter((r) => r.client_id === client.id).map((r) => [r.task_id, r.rate_cents])));
  const up = (patch) => setF((old) => ({ ...old, ...patch }));
  const save = async () => {
    const body = { ...f, rates: Object.entries(rates).map(([task_id, rate_cents]) => ({ task_id: Number(task_id), rate_cents })) };
    const res = await attempt(() => (isNew ? api('POST', '/api/clients', body) : api('PUT', `/api/clients/${client.id}`, body)), 'Kunde gespeichert');
    if (!res) return;
    set({ clients: upsert(state.clients, res.client), client_rates: res.client_rates });
    bump();
    onClose();
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: 'Kunde löschen?', text: `${client.name} wird endgültig gelöscht.`, confirm: 'Löschen', danger: true }))) return;
    if (await attempt(() => api('DELETE', `/api/clients/${client.id}`), 'Kunde gelöscht')) {
      set({ clients: state.clients.filter((c) => c.id !== client.id) });
      onClose();
    }
  };
  const tasks = s.tasks.filter((t) => !t.archived || rates[t.id] != null);
  return html`
    <${Modal} title=${isNew ? 'Neuer Kunde' : 'Kunde bearbeiten'} onClose=${onClose} onSubmit=${save}
      footer=${html`<${Footer} onClose=${onClose} onDelete=${remove} isNew=${isNew} disabled=${!f.name.trim()} />`}>
      <div class="form-grid">
        <${Field} label="Name" cls="c12"><input class="input" value=${f.name} onInput=${(e) => up({ name: e.target.value })} autofocus=${isNew} placeholder="Firmenname des Kunden" /><//>
        <${Field} label="E-Mail" cls="c6"><input class="input" type="email" value=${f.email} onInput=${(e) => up({ email: e.target.value })} /><//>
        <${Field} label="Abrechnen über" cls="c6" hint="Deine Firma, die diesem Kunden Rechnungen stellt."><${BusinessSelect} value=${f.business_id} onChange=${(id) => up({ business_id: id })} placeholder="Bei Rechnung wählen" /><//>
        <${Field} label="Rechnungsadresse" cls="c12"><textarea class="textarea" rows="3" value=${f.address} onInput=${(e) => up({ address: e.target.value })} placeholder="Straße&#10;PLZ Ort, Staat"></textarea><//>
        <${Field} label="Rechnungssprache" cls="c6" hint="Rechnungen sind englisch, außer hier ist Deutsch hinterlegt.">
          <select class="select" value=${f.language} onChange=${(e) => up({ language: e.target.value })}><option value="en">Englisch</option><option value="de">Deutsch</option></select>
        <//>
      </div>
      ${tasks.length > 0 && html`
        <div class="stack" style="gap:8px">
          <span class="label">Stundensätze für diesen Kunden <span class="muted" style="font-weight:450">– leer = Standardsatz der Aufgabe</span></span>
          <div class="rates">
            ${tasks.map((t) => html`
              <div class="rate-row" key=${t.id}>
                <i class="dot" style=${`background:${t.color}`}></i>
                <span>${t.name}</span>
                <${MoneyInput} value=${rates[t.id] ?? null} placeholder=${(t.rate_cents / 100).toFixed(2)}
                  onChange=${(cents) => setRates((old) => { const next = { ...old }; if (cents == null) delete next[t.id]; else next[t.id] = cents; return next; })} />
              </div>`)}
          </div>
        </div>`}
      <${Field} label="Interne Notizen"><textarea class="textarea" rows="2" value=${f.notes} onInput=${(e) => up({ notes: e.target.value })}></textarea><//>
      ${!isNew && html`<${ArchiveToggle} value=${f.archived} onChange=${(v) => up({ archived: v })} />`}
    <//>`;
}

export function ClientsView() {
  const s = useStore();
  const [edit, setEdit] = useState(null);
  const unbilled = Object.fromEntries((s.summary?.unbilled_by_client || []).map((r) => [r.client_id, r]));
  return html`
    <div class="page">
      <div class="page-head">
        <div><h1>Kunden</h1><div class="sub">Wem du Zeiten zuordnest und Rechnungen stellst.</div></div>
        <span class="spacer"></span>
        <button class="btn dark" onClick=${() => setEdit({})}><${Icon} name="plus" />Neuer Kunde</button>
      </div>
      <div class="card list">
        <div class="list-row head cols-clients"><span>Name</span><span class="hide-m">Abrechnen über</span><span class="hide-m r">Eigene Sätze</span><span class="r">Offen</span></div>
        ${!s.clients.length && html`<${Empty} icon="users" title="Noch keine Kunden">Lege deinen ersten Kunden an.<//>`}
        ${s.clients.map((c) => html`
          <div class=${`list-row cols-clients ${c.archived ? 'archived' : ''}`} key=${c.id} onClick=${() => setEdit(c)} tabindex="0" onKeyDown=${(e) => e.key === 'Enter' && setEdit(c)}>
            <div><b>${c.name}</b>${c.archived ? html` <span class="badge">Archiviert</span>` : ''}${c.email && html`<div class="muted" style="font-size:13px">${c.email}</div>`}</div>
            <span class="muted hide-m">${byId(s.businesses, c.business_id)?.name || '–'}</span>
            <span class="r muted hide-m">${s.client_rates.filter((r) => r.client_id === c.id).length || '–'}</span>
            <span class="r">${unbilled[c.id] ? html`<b style="color:var(--money)">${money(unbilled[c.id].amount_cents)}</b>` : html`<span class="muted">–</span>`}</span>
          </div>`)}
      </div>
      ${edit && html`<${ClientEditor} client=${edit} onClose=${() => setEdit(null)} />`}
    </div>`;
}

// -------------------------------------------------------------------- tasks
function TaskEditor({ task, onClose }) {
  const isNew = !task.id;
  const [f, setF] = useState({ name: '', rate_cents: null, color: '', archived: 0, ...task });
  const up = (patch) => setF((old) => ({ ...old, ...patch }));
  const save = async () => {
    const body = { ...f, rate_cents: f.rate_cents ?? 0 };
    const res = await attempt(() => (isNew ? api('POST', '/api/tasks', body) : api('PUT', `/api/tasks/${task.id}`, body)), 'Aufgabe gespeichert');
    if (!res) return;
    set({ tasks: upsert(state.tasks, res) });
    bump();
    onClose();
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: 'Aufgabe löschen?', text: `„${task.name}“ wird endgültig gelöscht.`, confirm: 'Löschen', danger: true }))) return;
    if (await attempt(() => api('DELETE', `/api/tasks/${task.id}`), 'Aufgabe gelöscht')) {
      set({ tasks: state.tasks.filter((t) => t.id !== task.id) });
      onClose();
    }
  };
  return html`
    <${Modal} narrow title=${isNew ? 'Neue Aufgabe' : 'Aufgabe bearbeiten'} onClose=${onClose} onSubmit=${save}
      footer=${html`<${Footer} onClose=${onClose} onDelete=${remove} isNew=${isNew} disabled=${!f.name.trim()} />`}>
      <${Field} label="Name"><input class="input" value=${f.name} onInput=${(e) => up({ name: e.target.value })} autofocus=${isNew} placeholder="z. B. Projektmanagement" /><//>
      <div class="row" style="align-items:flex-end">
        <div style="flex:1"><${Field} label="Stundensatz (USD)"><${MoneyInput} value=${f.rate_cents} onChange=${(c) => up({ rate_cents: c })} /><//></div>
        ${!isNew && html`<${Field} label="Farbe"><input type="color" value=${f.color} onInput=${(e) => up({ color: e.target.value })} /><//>`}
      </div>
      <small class="muted">Der Satz gilt für alle Kunden. Abweichende Sätze stellst du beim jeweiligen Kunden ein. Änderungen wirken auf alle noch nicht abgerechneten Zeiten.</small>
      ${!isNew && html`<${ArchiveToggle} value=${f.archived} onChange=${(v) => up({ archived: v })} />`}
    <//>`;
}

export function TasksView() {
  const s = useStore();
  const [edit, setEdit] = useState(null);
  return html`
    <div class="page">
      <div class="page-head">
        <div><h1>Aufgaben</h1><div class="sub">Tätigkeiten mit Stundensatz – z. B. Projektmanagement, Meeting, Hilfsarbeiten.</div></div>
        <span class="spacer"></span>
        <button class="btn dark" onClick=${() => setEdit({})}><${Icon} name="plus" />Neue Aufgabe</button>
      </div>
      <div class="card list">
        <div class="list-row head cols-tasks"><span></span><span>Name</span><span class="hide-m r">Kunden-Sätze</span><span class="r">Stundensatz</span></div>
        ${!s.tasks.length && html`<${Empty} icon="tag" title="Noch keine Aufgaben">Lege Aufgaben mit ihrem Stundensatz an.<//>`}
        ${s.tasks.map((t) => html`
          <div class=${`list-row cols-tasks ${t.archived ? 'archived' : ''}`} key=${t.id} onClick=${() => setEdit(t)} tabindex="0" onKeyDown=${(e) => e.key === 'Enter' && setEdit(t)}>
            <i class="dot" style=${`background:${t.color};width:12px;height:12px`}></i>
            <div><b>${t.name}</b>${t.archived ? html` <span class="badge">Archiviert</span>` : ''}</div>
            <span class="r muted hide-m">${s.client_rates.filter((r) => r.task_id === t.id).length || '–'}</span>
            <b class="r">${money(t.rate_cents)}<span class="muted" style="font-weight:450"> /h</span></b>
          </div>`)}
      </div>
      ${edit && html`<${TaskEditor} task=${edit} onClose=${() => setEdit(null)} />`}
    </div>`;
}

// --------------------------------------------------------------- businesses
function BusinessEditor({ business, onClose }) {
  const isNew = !business.id;
  const [f, setF] = useState({ name: '', email: '', phone: '', address: '', invoice_prefix: 'INV-', next_invoice_no: 1, default_message: '', terms_days: 0, archived: 0, ...business });
  const up = (patch) => setF((old) => ({ ...old, ...patch }));
  const save = async () => {
    const body = { ...f, next_invoice_no: Number(f.next_invoice_no) || 1, terms_days: Number(f.terms_days) || 0 };
    const res = await attempt(() => (isNew ? api('POST', '/api/businesses', body) : api('PUT', `/api/businesses/${business.id}`, body)), 'Firma gespeichert');
    if (!res) return;
    set({ businesses: upsert(state.businesses, res) });
    onClose();
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: 'Firma löschen?', text: `${business.name} wird endgültig gelöscht.`, confirm: 'Löschen', danger: true }))) return;
    if (await attempt(() => api('DELETE', `/api/businesses/${business.id}`), 'Firma gelöscht')) {
      set({ businesses: state.businesses.filter((b) => b.id !== business.id) });
      onClose();
    }
  };
  return html`
    <${Modal} title=${isNew ? 'Neue Firma' : 'Firma bearbeiten'} onClose=${onClose} onSubmit=${save}
      footer=${html`<${Footer} onClose=${onClose} onDelete=${remove} isNew=${isNew} disabled=${!f.name.trim()} />`}>
      <div class="form-grid">
        <${Field} label="Firmenname" cls="c12"><input class="input" value=${f.name} onInput=${(e) => up({ name: e.target.value })} autofocus=${isNew} placeholder="z. B. Pacific Sol LLC" /><//>
        <${Field} label="E-Mail" cls="c6"><input class="input" type="email" value=${f.email} onInput=${(e) => up({ email: e.target.value })} /><//>
        <${Field} label="Telefon" cls="c6"><input class="input" value=${f.phone} onInput=${(e) => up({ phone: e.target.value })} /><//>
        <${Field} label="Adresse" cls="c12"><textarea class="textarea" rows="3" value=${f.address} onInput=${(e) => up({ address: e.target.value })} placeholder="PO Box …&#10;Ort, Staat PLZ"></textarea><//>
        <${Field} label="Nummern-Präfix" cls="c4 half"><input class="input" value=${f.invoice_prefix} onInput=${(e) => up({ invoice_prefix: e.target.value })} placeholder="PS-" /><//>
        <${Field} label="Nächste Nr." cls="c4 half" hint=${`→ ${f.invoice_prefix}${f.next_invoice_no}`}><input class="input num" type="number" min="1" value=${f.next_invoice_no} onInput=${(e) => up({ next_invoice_no: e.target.value })} /><//>
        <${Field} label="Zahlungsziel (Tage)" cls="c4 half" hint="0 = sofort fällig"><input class="input num" type="number" min="0" max="365" value=${f.terms_days} onInput=${(e) => up({ terms_days: e.target.value })} /><//>
        <${Field} label="Standardtext auf Rechnungen" cls="c12" hint="Zahlungshinweis, Bankverbindung, Dank – wird bei jeder neuen Rechnung vorgeschlagen.">
          <textarea class="textarea" rows="4" value=${f.default_message} onInput=${(e) => up({ default_message: e.target.value })} placeholder="Please submit payment by ACH transfer. …"></textarea>
        <//>
      </div>
      ${!isNew && html`<${ArchiveToggle} value=${f.archived} onChange=${(v) => up({ archived: v })} />`}
    <//>`;
}

export function BusinessesView() {
  const s = useStore();
  const [edit, setEdit] = useState(null);
  return html`
    <div class="page">
      <div class="page-head">
        <div><h1>Firmen</h1><div class="sub">Deine eigenen Gesellschaften als Rechnungsabsender – jede mit eigenem Nummernkreis.</div></div>
        <span class="spacer"></span>
        <button class="btn dark" onClick=${() => setEdit({})}><${Icon} name="plus" />Neue Firma</button>
      </div>
      <div class="card list">
        <div class="list-row head cols-biz"><span>Name</span><span class="hide-m">Kontakt</span><span class="r">Nächste Rechnung</span></div>
        ${!s.businesses.length && html`<${Empty} icon="building" title="Noch keine Firma">Lege die Firma an, in deren Namen du abrechnest.<//>`}
        ${s.businesses.map((b) => html`
          <div class=${`list-row cols-biz ${b.archived ? 'archived' : ''}`} key=${b.id} onClick=${() => setEdit(b)} tabindex="0" onKeyDown=${(e) => e.key === 'Enter' && setEdit(b)}>
            <div><b>${b.name}</b>${b.archived ? html` <span class="badge">Archiviert</span>` : ''}</div>
            <span class="muted hide-m">${b.email || b.phone || '–'}</span>
            <b class="r" style="font-variant-numeric:normal">${b.invoice_prefix}${b.next_invoice_no}</b>
          </div>`)}
      </div>
      ${edit && html`<${BusinessEditor} business=${edit} onClose=${() => setEdit(null)} />`}
    </div>`;
}
