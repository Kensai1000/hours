import { html, useEffect, useState } from '../lib.js';
import { state, set, api, attempt, bump, useStore } from '../store.js';
import { isoDate, hm, money, shortDate } from '../format.js';
import { Icon, Field, Empty, Modal, InvoiceBadge, confirmDialog } from '../ui.js';
import { InvoiceDocument } from '../invoice-doc.js';

export function InvoicesView() {
  const s = useStore();
  const [list, setList] = useState(null);
  const [filter, setFilter] = useState('all');
  useEffect(() => { api('GET', '/api/invoices').then((d) => setList(d.invoices)).catch(() => {}); }, [s.rev]);
  const today = isoDate();
  const shown = (list || []).filter((i) => filter === 'all' || (filter === 'due' ? i.status === 'open' || i.status === 'sent' : i.status === filter));
  const inv = s.summary?.invoices;
  return html`
    <div class="page">
      <div class="page-head">
        <div><h1>Rechnungen</h1></div>
        <span class="spacer"></span>
        <a class="btn dark" href="#/abrechnen"><${Icon} name="plus" />Neue Rechnung</a>
      </div>
      ${inv && html`
        <div class="stats" style="grid-template-columns:repeat(3,minmax(0,1fr))">
          <div class="card stat"><h3>Ausstehend</h3><div class="stat-value" style=${inv.outstanding_cents ? 'color:var(--money)' : ''}>${money(inv.outstanding_cents)}</div><div class="stat-sub">${inv.outstanding_count} ${inv.outstanding_count === 1 ? 'Rechnung' : 'Rechnungen'}</div></div>
          <div class="card stat"><h3>Bezahlt ${s.summaryYear}</h3><div class="stat-value" style="color:var(--ok)">${money(inv.paid_year_cents)}</div><div class="stat-sub">Zahlungseingang</div></div>
          <div class="card stat"><h3>Berechnet ${s.summaryYear}</h3><div class="stat-value">${money(inv.invoiced_year_cents)}</div><div class="stat-sub">nach Rechnungsdatum</div></div>
        </div>`}
      <div class="row">
        <div class="seg">
          ${[['all', 'Alle'], ['due', 'Ausstehend'], ['paid', 'Bezahlt'], ['void', 'Storniert']].map(([key, label]) => html`
            <button class=${filter === key ? 'on' : ''} onClick=${() => setFilter(key)}>${label}</button>`)}
        </div>
      </div>
      <div class="card list">
        <div class="list-row head cols-invoices"><span>Nr.</span><span>Kunde</span><span class="hide-m">Firma</span><span class="hide-m">Datum</span><span class="hide-m">Status</span><span class="r">Betrag</span></div>
        ${list && !shown.length && html`<${Empty} icon="receipt" title="Keine Rechnungen">Unter <a href="#/abrechnen">Abrechnen</a> erstellst du aus offenen Zeiten eine Rechnung.<//>`}
        ${shown.map((i) => html`
          <a class="list-row cols-invoices" key=${i.id} href=${`#/rechnungen/${i.id}`}>
            <b>${i.number}</b>
            <span>${i.client_name}</span>
            <span class="muted hide-m">${i.business_name}</span>
            <span class="num hide-m">${shortDate(i.issue_date)}</span>
            <span class="hide-m"><${InvoiceBadge} invoice=${i} today=${today} /></span>
            <b class="r" style=${i.status === 'void' ? 'text-decoration:line-through;color:var(--ink-3)' : ''}>${money(i.total_cents)}</b>
          </a>`)}
      </div>
    </div>`;
}

export function InvoiceView({ id }) {
  const s = useStore();
  const [invoice, setInvoice] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    setInvoice(null);
    api('GET', `/api/invoices/${id}`).then(setInvoice).catch((err) => setError(err.message));
  }, [id]);

  if (error) return html`<div class="page"><div class="card"><${Empty} icon="receipt" title=${error}><a href="#/rechnungen">Zur Übersicht</a><//></div></div>`;
  if (!invoice) return html`<div class="page"><div class="muted">Lädt …</div></div>`;

  const setStatus = async (status, label) => {
    const res = await attempt(() => api('PATCH', `/api/invoices/${id}`, { status }), label);
    if (res) { setInvoice(res); bump(); }
  };
  const voidIt = async () => {
    const ok = await confirmDialog({ title: `Rechnung ${invoice.number} stornieren?`, text: `Die ${invoice.entries.length} enthaltenen Zeiten werden wieder freigegeben und können neu abgerechnet werden. Die Rechnung bleibt als „storniert“ erhalten.`, confirm: 'Stornieren', danger: true });
    if (!ok) return;
    const res = await attempt(() => api('POST', `/api/invoices/${id}/void`, {}), 'Rechnung storniert – Zeiten wieder offen');
    if (res) { setInvoice(res); bump(); }
  };
  const remove = async () => {
    const ok = await confirmDialog({ title: `Rechnung ${invoice.number} löschen?`, text: 'Die Rechnung wird endgültig entfernt. Enthaltene Zeiten werden wieder freigegeben. War es die zuletzt vergebene Nummer, wird sie wieder frei.', confirm: 'Endgültig löschen', danger: true });
    if (!ok) return;
    if (await attempt(() => api('DELETE', `/api/invoices/${id}`), 'Rechnung gelöscht')) {
      const boot = await attempt(() => api('GET', '/api/bootstrap'));
      if (boot) set({ businesses: boot.businesses });
      bump();
      location.hash = '#/rechnungen';
    }
  };
  const print = () => {
    const title = document.title;
    document.title = `${invoice.number} ${invoice.client.name}`;
    window.print();
    setTimeout(() => { document.title = title; }, 500);
  };
  const isVoid = invoice.status === 'void';

  return html`
    <div class="page">
      <div class="page-head no-print">
        <div>
          <a class="back" href="#/rechnungen"><${Icon} name="left" />Rechnungen</a>
          <h1>Rechnung ${invoice.number}</h1>
        </div>
        <span class="spacer"></span>
        <button class="btn dark" onClick=${print}><${Icon} name="printer" />Drucken / PDF</button>
      </div>
      <div class="invoice-layout">
        <div class="preview-scale"><${InvoiceDocument} invoice=${invoice} business=${invoice.business} client=${invoice.client} /></div>
        <div class="invoice-side no-print">
          <div class="card card-pad stack">
            <div class="row"><h3>Betrag</h3><span class="spacer"></span><${InvoiceBadge} invoice=${invoice} today=${isoDate()} /></div>
            <div class="side-total">${money(invoice.total_cents)}</div>
            <div class="stack" style="gap:6px">
              <div class="kv"><span>Kunde</span><span>${invoice.client.name}</span></div>
              <div class="kv"><span>Datum</span><span class="num">${shortDate(invoice.issue_date)}</span></div>
              <div class="kv"><span>Fällig</span><span class="num">${shortDate(invoice.due_date)}</span></div>
              <div class="kv"><span>Zeiten</span><span class="num">${invoice.entries.length} · ${hm(invoice.minutes)} Std</span></div>
              ${invoice.paid_at && html`<div class="kv"><span>Bezahlt am</span><span class="num">${shortDate(invoice.paid_at.slice(0, 10))}</span></div>`}
            </div>
            ${!isVoid && html`
              <div class="stack" style="gap:8px">
                ${invoice.status === 'open' && html`<button class="btn" onClick=${() => setStatus('sent', 'Als versendet markiert')}><${Icon} name="send" />Als versendet markieren</button>`}
                ${invoice.status !== 'paid' && html`<button class="btn primary" onClick=${() => setStatus('paid', 'Als bezahlt markiert')}><${Icon} name="check" />Als bezahlt markieren</button>`}
                ${invoice.status !== 'open' && html`<button class="btn ghost" onClick=${() => setStatus(invoice.status === 'paid' ? 'sent' : 'open', 'Status zurückgesetzt')}><${Icon} name="undo" />${invoice.status === 'paid' ? 'Zahlung zurücknehmen' : 'Zurück auf „offen“'}</button>`}
                <button class="btn ghost" onClick=${() => setEditing(true)}><${Icon} name="pencil" />Datum & Text bearbeiten</button>
              </div>`}
          </div>
          <div class="card card-pad stack" style="gap:8px">
            <h3>${isVoid ? 'Storniert' : 'Korrigieren'}</h3>
            <small class="muted">${isVoid
              ? 'Die Zeiten dieser Rechnung sind wieder offen.'
              : 'Die enthaltenen Zeiten sind gesperrt. Zum Ändern die Rechnung stornieren oder löschen – dann sind die Zeiten wieder offen.'}</small>
            ${!isVoid && html`<button class="btn danger" onClick=${voidIt}><${Icon} name="ban" />Stornieren</button>`}
            <button class="btn ghost danger" onClick=${remove}><${Icon} name="trash" />Löschen</button>
          </div>
        </div>
      </div>
      ${editing && html`<${InvoiceEditor} invoice=${invoice} onClose=${() => setEditing(false)} onSaved=${(inv) => { setInvoice(inv); setEditing(false); bump(); }} />`}
    </div>`;
}

function InvoiceEditor({ invoice, onClose, onSaved }) {
  const [f, setF] = useState({ issue_date: invoice.issue_date, due_date: invoice.due_date, message: invoice.message });
  const save = async () => {
    const res = await attempt(() => api('PATCH', `/api/invoices/${invoice.id}`, f), 'Gespeichert');
    if (res) onSaved(res);
  };
  return html`
    <${Modal} title=${`Rechnung ${invoice.number} bearbeiten`} onClose=${onClose} onSubmit=${save}
      footer=${html`<button type="button" class="btn ghost" onClick=${onClose}>Abbrechen</button><button class="btn primary">Speichern</button>`}>
      <div class="form-grid">
        <${Field} label="Rechnungsdatum" cls="c6 half"><input class="input" type="date" value=${f.issue_date} onInput=${(e) => setF({ ...f, issue_date: e.target.value })} /><//>
        <${Field} label="Fällig am" cls="c6 half"><input class="input" type="date" value=${f.due_date} onInput=${(e) => setF({ ...f, due_date: e.target.value })} /><//>
        <${Field} label="Nachricht / Zahlungshinweis" cls="c12"><textarea class="textarea" rows="5" value=${f.message} onInput=${(e) => setF({ ...f, message: e.target.value })}></textarea><//>
      </div>
    <//>`;
}
