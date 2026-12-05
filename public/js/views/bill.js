import { html, useEffect, useState, useMemo } from '../lib.js';
import { state, set, api, attempt, bump, useStore, byId, active, toast } from '../store.js';
import { isoDate, addDays, hm, money, money0, shortDate, tinyDate, parseIso } from '../format.js';
import { Icon, BusinessSelect, Field, Empty, MoneyInput } from '../ui.js';
import { InvoiceDocument } from '../invoice-doc.js';

export function BillView() {
  const s = useStore();
  const rows = s.summary?.unbilled_by_client || [];
  return html`
    <div class="page">
      <div class="page-head">
        <div>
          <h1>Abrechnen</h1>
          <div class="sub">Offene Zeiten je Kunde. Eine Rechnung sperrt ihre Zeiten – doppelt abrechnen ist ausgeschlossen.</div>
        </div>
      </div>
      ${s.summary && !rows.length && html`
        <div class="card"><${Empty} icon="check" title="Alles abgerechnet">Es gibt keine offenen, abrechenbaren Zeiten.<//></div>`}
      <div class="bill-grid">
        ${rows.map((r) => html`
          <div class="card bill-card" key=${r.client_id}>
            <div>
              <h2>${r.name}</h2>
              <div class="muted" style="font-size:13px">${r.count} ${r.count === 1 ? 'Eintrag' : 'Einträge'} · ${r.oldest === r.newest ? shortDate(r.oldest) : `${shortDate(r.oldest)} – ${shortDate(r.newest)}`}</div>
            </div>
            <div class="row" style="align-items:baseline">
              <span class="bill-amount">${money(r.amount_cents)}</span>
              <span class="muted num">${hm(r.minutes)} Std</span>
            </div>
            <a class="btn primary" href=${`#/abrechnen/${r.client_id}`}><${Icon} name="receipt" />Rechnung erstellen</a>
          </div>`)}
      </div>
    </div>`;
}

export function BuilderView({ clientId }) {
  const s = useStore();
  const client = byId(s.clients, clientId);
  const businesses = active(s.businesses);
  const [entries, setEntries] = useState(null);
  const [picked, setPicked] = useState(new Set());
  const [businessId, setBusinessId] = useState(() => (client?.business_id && byId(businesses, client.business_id) ? client.business_id : businesses[0]?.id ?? null));
  const business = byId(s.businesses, businessId);
  const [form, setForm] = useState({ number: '', issue_date: isoDate(), due_date: '', grouping: 'entry', message: null, discount: null });
  const [extras, setExtras] = useState([]);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const up = (patch) => setForm((f) => ({ ...f, ...patch }));

  useEffect(() => {
    api('GET', `/api/entries?client_id=${clientId}&status=unbilled&limit=500`).then((d) => {
      const list = [...d.entries].reverse(); // oldest first, like the invoice
      setEntries(list);
      setPicked(new Set(list.map((e) => e.id)));
    }).catch((err) => setError(err.message));
  }, [clientId]);

  const message = form.message ?? business?.default_message ?? '';
  const dueDate = form.due_date || (form.issue_date ? addDays(form.issue_date, business?.terms_days ?? 0) : '');
  const body = useMemo(() => ({
    client_id: clientId,
    business_id: businessId,
    entry_ids: [...picked],
    grouping: form.grouping,
    issue_date: form.issue_date,
    due_date: dueDate,
    number: form.number,
    message,
    discount_cents: form.discount ?? 0,
    extra_items: extras.filter((x) => x.title.trim() && x.unit_cents != null).map((x) => ({ title: x.title, quantity: Number(String(x.quantity).replace(',', '.')) || 1, unit_cents: x.unit_cents })),
  }), [clientId, businessId, picked, form, extras, message, dueDate]);

  useEffect(() => {
    if (!entries || !businessId) return undefined;
    let alive = true;
    const t = setTimeout(() => {
      api('POST', '/api/invoices/preview', body)
        .then((p) => { if (alive) { setPreview(p); setError(''); } })
        .catch((err) => { if (alive) { setPreview(null); setError(err.message); } });
    }, 180);
    return () => { alive = false; clearTimeout(t); };
  }, [body, entries]);

  if (!client) return html`<div class="page"><div class="card"><${Empty} icon="users" title="Kunde nicht gefunden"><a href="#/abrechnen">Zurück</a><//></div></div>`;
  if (!businesses.length) {
    return html`<div class="page"><div class="card"><${Empty} icon="building" title="Noch keine Firma angelegt">
      Für den Rechnungskopf und die Rechnungsnummern brauchst du eine Firma.<br /><a class="btn primary" style="margin-top:12px" href="#/firmen">Firma anlegen</a><//></div></div>`;
  }

  const toggle = (id) => setPicked((old) => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const pickUntil = (date) => setPicked(new Set(entries.filter((e) => e.date <= date).map((e) => e.id)));
  const lastMonthEnd = isoDate(new Date(new Date().getFullYear(), new Date().getMonth(), 0));
  const pickedMinutes = (entries || []).filter((e) => picked.has(e.id)).reduce((sum, e) => sum + e.minutes, 0);

  const create = async () => {
    setBusy(true);
    const invoice = await attempt(() => api('POST', '/api/invoices', body));
    setBusy(false);
    if (!invoice) return;
    // The business' next number moved on – refresh it locally.
    set({ businesses: state.businesses.map((b) => (b.id === businessId && invoice.number === `${b.invoice_prefix}${b.next_invoice_no}` ? { ...b, next_invoice_no: b.next_invoice_no + 1 } : b)) });
    bump();
    toast(`Rechnung ${invoice.number} erstellt – ${invoice.entries.length} Zeiten gesperrt`);
    location.hash = `#/rechnungen/${invoice.id}`;
  };

  return html`
    <div class="page">
      <div class="page-head">
        <div>
          <a class="back" href="#/abrechnen"><${Icon} name="left" />Abrechnen</a>
          <h1>Rechnung für ${client.name}</h1>
        </div>
      </div>
      <div class="builder">
        <div class="stack">
          <div class="card">
            <div class="card-head">
              <h2>Zeiten</h2>
              <span class="muted num" style="font-size:13.5px">${picked.size} von ${entries?.length ?? 0} · ${hm(pickedMinutes)} Std</span>
              <span class="spacer"></span>
              <button class="btn sm ghost" onClick=${() => setPicked(new Set(entries.map((e) => e.id)))}>Alle</button>
              <button class="btn sm ghost" onClick=${() => pickUntil(lastMonthEnd)} title=${`Alles bis ${shortDate(lastMonthEnd)}`}>Bis Vormonat</button>
              <button class="btn sm ghost" onClick=${() => setPicked(new Set())}>Keine</button>
            </div>
            <div class="pick-list">
              ${entries && !entries.length && html`<${Empty} icon="check" title="Keine offenen Zeiten">Du kannst trotzdem freie Positionen abrechnen.<//>`}
              ${(entries || []).map((e) => html`
                <label class=${`pick ${picked.has(e.id) ? '' : 'off'}`} key=${e.id}>
                  <input type="checkbox" checked=${picked.has(e.id)} onChange=${() => toggle(e.id)} />
                  <span class="num hide-m">${tinyDate(e.date)}${parseIso(e.date).getFullYear() !== new Date().getFullYear() ? `.${String(parseIso(e.date).getFullYear()).slice(2)}` : ''}</span>
                  <span class="t"><b>${e.task_name}</b>${e.description ? ` – ${e.description}` : ''}</span>
                  <span class="r">${hm(e.minutes)}</span>
                  <span class="r hide-m">${money(e.amount_cents)}</span>
                </label>`)}
            </div>
          </div>

          <div class="card card-pad stack">
            <h2>Rechnungsdaten</h2>
            <div class="form-grid">
              <${Field} label="Firma (Absender)" cls="c6"><${BusinessSelect} value=${businessId} onChange=${(id) => id && setBusinessId(id)} placeholder="Firma wählen" /><//>
              <${Field} label="Rechnungsnummer" cls="c6">
                <input class="input" value=${form.number} placeholder=${business ? `${business.invoice_prefix}${business.next_invoice_no}` : ''} onInput=${(e) => up({ number: e.target.value })} />
              <//>
              <${Field} label="Rechnungsdatum" cls="c6 half"><input class="input" type="date" value=${form.issue_date} onInput=${(e) => up({ issue_date: e.target.value })} /><//>
              <${Field} label="Fällig am" cls="c6 half"><input class="input" type="date" value=${dueDate} min=${form.issue_date} onInput=${(e) => up({ due_date: e.target.value })} /><//>
              <div class="field c12">
                <span>Positionen</span>
                <div class="seg" style="justify-self:start">
                  <button type="button" class=${form.grouping === 'entry' ? 'on' : ''} onClick=${() => up({ grouping: 'entry' })}>Jede Zeit einzeln</button>
                  <button type="button" class=${form.grouping === 'task' ? 'on' : ''} onClick=${() => up({ grouping: 'task' })}>Nach Aufgabe zusammengefasst</button>
                </div>
              </div>
            </div>

            <div class="stack" style="gap:8px">
              <span class="label">Zusätzliche Positionen</span>
              ${extras.map((x, i) => html`
                <div class="extra-row" key=${x.key}>
                  <input class="input" placeholder="Bezeichnung" value=${x.title} onInput=${(e) => setExtras(extras.map((y, j) => (j === i ? { ...y, title: e.target.value } : y)))} />
                  <input class="input num" inputmode="decimal" title="Menge" value=${x.quantity} onInput=${(e) => setExtras(extras.map((y, j) => (j === i ? { ...y, quantity: e.target.value } : y)))} />
                  <${MoneyInput} value=${x.unit_cents} onChange=${(c) => setExtras(extras.map((y, j) => (j === i ? { ...y, unit_cents: c } : y)))} />
                  <button type="button" class="btn ghost icon-only" onClick=${() => setExtras(extras.filter((_, j) => j !== i))} aria-label="Position entfernen"><${Icon} name="x" /></button>
                </div>`)}
              <div><button type="button" class="btn sm" onClick=${() => setExtras([...extras, { key: Date.now(), title: '', quantity: '1', unit_cents: null }])}><${Icon} name="plus" />Position hinzufügen</button></div>
            </div>

            <div class="form-grid">
              <${Field} label="Rabatt (USD)" cls="c4"><${MoneyInput} value=${form.discount} onChange=${(c) => up({ discount: c })} /><//>
              <${Field} label="Nachricht / Zahlungshinweis" cls="c12">
                <textarea class="textarea" rows="4" value=${message} onInput=${(e) => up({ message: e.target.value })} placeholder="z. B. Bankverbindung, Dankeschön …"></textarea>
              <//>
            </div>
          </div>
        </div>

        <div class="builder-side">
          <div class="card sum-bar">
            <div>
              <h3>Rechnungsbetrag</h3>
              <div class="total">${preview ? money(preview.total_cents) : '–'}</div>
            </div>
            <span class="spacer"></span>
            <button class="btn primary lg" onClick=${create} disabled=${!preview || busy}>
              <${Icon} name="lock" />Rechnung erstellen
            </button>
          </div>
          ${error && html`<div class="card card-pad" style="color:var(--danger)">${error}</div>`}
          ${preview && html`
            <div class="preview-scale"><${InvoiceDocument} invoice=${{ ...preview, status: 'open' }} business=${business} client=${client} /></div>
            <small class="muted" style="text-align:center">Vorschau · Beim Erstellen werden ${preview.entry_ids.length} Zeiten als abgerechnet gesperrt.</small>`}
        </div>
      </div>
    </div>`;
}
