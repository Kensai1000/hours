import { html, useEffect, useState, useMemo } from '../lib.js';
import { state, api, attempt, bump, useStore, byId, rateFor, remember, loadSummary, active } from '../store.js';
import { isoDate, dayLabel, hm, hmWords, money, money0, parseDuration, MONTHS, MONTHS_LONG } from '../format.js';
import { Icon, ClientSelect, TaskSelect, BusinessSelect, Field, Empty, confirmDialog } from '../ui.js';

const pad = (n) => String(n).padStart(2, '0');
const PERIODS = [['month', 'Dieser Monat'], ['last_month', 'Letzter Monat'], ['year', 'Dieses Jahr'], ['last_year', 'Letztes Jahr'], ['all', 'Gesamter Zeitraum']];

function periodRange(period) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const month = (yy, mm) => [isoDate(new Date(yy, mm, 1)), isoDate(new Date(yy, mm + 1, 0))];
  if (period === 'month') return month(y, m);
  if (period === 'last_month') return month(y, m - 1);
  if (period === 'year') return [`${y}-01-01`, `${y}-12-31`];
  if (period === 'last_year') return [`${y - 1}-01-01`, `${y - 1}-12-31`];
  return [null, null];
}

export function EntryForm({ entry, onDone }) {
  const s = useStore();
  const isNew = !entry;
  const [f, setF] = useState(() => entry
    ? { date: entry.date, duration: hm(entry.minutes), client_id: entry.client_id, task_id: entry.task_id, business_id: entry.business_id, description: entry.description, state: entry.state }
    : { date: isoDate(), duration: '', client_id: remember('last-client') ?? null, task_id: remember('last-task') ?? null, business_id: undefined, description: '', state: 'open' });
  const [busy, setBusy] = useState(false);
  const up = (patch) => setF((old) => ({ ...old, ...patch }));
  const minutes = parseDuration(f.duration);
  const client = byId(s.clients, f.client_id);
  const businessId = f.business_id === undefined ? client?.business_id ?? null : f.business_id;
  const rate = f.client_id && f.task_id ? rateFor(f.client_id, f.task_id) : null;
  const valid = minutes && f.client_id && f.task_id && f.date;

  const save = async (e) => {
    e?.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    const body = { date: f.date, minutes, client_id: f.client_id, task_id: f.task_id, business_id: businessId, description: f.description, state: f.state };
    const res = await attempt(() => (isNew ? api('POST', '/api/entries', body) : api('PUT', `/api/entries/${entry.id}`, body)), isNew ? 'Zeit eingetragen' : 'Gespeichert');
    setBusy(false);
    if (!res) return;
    remember('last-client', f.client_id);
    remember('last-task', f.task_id);
    bump();
    onDone();
  };
  const remove = async () => {
    const ok = await confirmDialog({ title: 'Eintrag löschen?', text: `${hmWords(entry.minutes)} am ${dayLabel(entry.date)} werden endgültig gelöscht.`, confirm: 'Löschen', danger: true });
    if (!ok) return;
    if (await attempt(() => api('DELETE', `/api/entries/${entry.id}`), 'Eintrag gelöscht')) { bump(); onDone(); }
  };

  let hint = 'z. B. 1:30 · 1,5 · 90m · 45';
  let hintErr = false;
  if (f.duration.trim()) {
    if (minutes) hint = `= ${hmWords(minutes)}${rate != null && f.state !== 'nonbillable' ? ` · ${money(Math.round(Math.round(minutes / 60 * 100) / 100 * rate))}` : ''}`;
    else { hint = 'Dauer nicht erkannt'; hintErr = true; }
  }

  return html`
    <form class="entry-form" onSubmit=${save} onKeyDown=${(e) => { if (e.key === 'Escape') onDone(); if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save(e); }}>
      <div class="form-grid">
        <${Field} label="Datum" cls="c3">
          <input class="input" type="date" value=${f.date} onInput=${(e) => up({ date: e.target.value })} required />
        <//>
        <${Field} label="Dauer" cls="c3">
          <input class=${`input num ${hintErr ? 'invalid' : ''}`} value=${f.duration} placeholder="0:00" autofocus=${isNew}
            onInput=${(e) => up({ duration: e.target.value })} onBlur=${() => minutes && up({ duration: hm(minutes) })} />
        <//>
        <${Field} label="Kunde" cls="c3"><${ClientSelect} value=${f.client_id} onChange=${(id) => up({ client_id: id, business_id: undefined })} placeholder="Kunde wählen" /><//>
        <${Field} label="Aufgabe" cls="c3"><${TaskSelect} value=${f.task_id} onChange=${(id) => up({ task_id: id })} placeholder="Aufgabe wählen" /><//>
        <div class="c12 row" style="margin-top:-8px">
          <span class=${`hint ${hintErr ? 'err' : ''}`}>${hint}</span>
          <span class="spacer"></span>
          ${rate != null && html`<span class="hint" style="color:var(--ink-3)">Stundensatz ${money(rate)}</span>`}
        </div>
        <${Field} label="Beschreibung" cls="c12">
          <textarea class="textarea" rows="2" value=${f.description} placeholder="Was hast du gemacht? (erscheint auf der Rechnung)"
            onInput=${(e) => up({ description: e.target.value })}></textarea>
        <//>
        ${active(s.businesses, businessId).length > 1 && html`
          <${Field} label="Firma" cls="c4"><${BusinessSelect} value=${businessId} onChange=${(id) => up({ business_id: id })} /><//>`}
        <div class="field c8">
          <span>Abrechnung</span>
          <div class="seg" style="justify-self:start">
            ${[['open', 'Abrechenbar'], ['nonbillable', 'Nicht abrechenbar'], ['external', 'Extern abgerechnet']].map(([key, label]) => html`
              <button type="button" class=${f.state === key ? 'on' : ''} onClick=${() => up({ state: key })}>${label}</button>`)}
          </div>
        </div>
      </div>
      <div class="row">
        ${!isNew && html`<button type="button" class="btn ghost danger" onClick=${remove}><${Icon} name="trash" />Löschen</button>`}
        <span class="spacer"></span>
        <button type="button" class="btn ghost" onClick=${onDone}>Abbrechen</button>
        <button class="btn primary" disabled=${!valid || busy}><${Icon} name="check" />${isNew ? 'Eintragen' : 'Speichern'}</button>
      </div>
    </form>`;
}

function EntryBadge({ e }) {
  if (e.invoice_id) return html`<a class="badge billed" href=${`#/rechnungen/${e.invoice_id}`} onClick=${(ev) => ev.stopPropagation()} title="Abgerechnet – zur Rechnung"><${Icon} name="lock" />${e.invoice_number}</a>`;
  if (e.state === 'external') return html`<span class="badge">Extern abgerechnet</span>`;
  if (e.state === 'nonbillable') return html`<span class="badge">Nicht abrechenbar</span>`;
  return html`<span class="badge open">Offen</span>`;
}

function Overview({ summary, year, onYear }) {
  const maxMonth = Math.max(60, ...summary.months.map((m) => m.minutes));
  const nowMonth = new Date().getFullYear() === year ? new Date().getMonth() + 1 : 0;
  const byMonth = Object.fromEntries(summary.months.map((m) => [m.month, m]));
  const years = [...new Set([new Date().getFullYear(), year, ...summary.years])].sort((a, b) => b - a);
  const tasks = summary.by_task.slice(0, 6);
  return html`
    <div class="card chart">
      <div>
        <div class="chart-head">
          <span class="chart-total">${hm(summary.total.minutes)}</span>
          <span class="muted">Stunden · ${money0(summary.total.amount_cents)}</span>
          <span class="spacer"></span>
          <select class="select" style="width:auto;height:32px;font-size:13px;border-radius:8px" value=${year} onChange=${(e) => onYear(Number(e.target.value))} aria-label="Jahr">
            ${years.map((y) => html`<option value=${y}>${y}</option>`)}
          </select>
        </div>
        <div class="months">
          ${MONTHS.map((label, i) => {
            const m = byMonth[i + 1];
            return html`
              <div class=${`month ${nowMonth === i + 1 ? 'now' : ''}`} key=${i}>
                ${m && html`<div class="month-tip">${hm(m.minutes)} · ${money0(m.amount_cents)}</div>`}
                <div class="month-track"><div class="month-bar" style=${`height:${m ? Math.max(3, (m.minutes / maxMonth) * 100) : 0}%;${m ? '' : 'min-height:0'}`}></div></div>
                <span>${label}</span>
              </div>`;
          })}
        </div>
      </div>
      <div>
        <h3 style="margin-bottom:16px">Nach Aufgabe</h3>
        ${tasks.length
          ? html`
            <div class="dist">${tasks.map((t) => html`<i key=${t.task_id} style=${`flex-grow:${t.minutes};background:${t.color}`} title=${t.name}></i>`)}</div>
            <ul class="legend">
              ${tasks.map((t) => html`<li key=${t.task_id}><i class="dot" style=${`background:${t.color}`}></i><b>${t.name}</b><span>${hm(t.minutes)} · ${money0(t.amount_cents)}</span></li>`)}
            </ul>`
          : html`<p class="muted">Noch keine Zeiten in ${year}.</p>`}
      </div>
    </div>`;
}

export function TimesView() {
  const s = useStore();
  const [filters, setFilters] = useState({ period: 'year', client_id: '', task_id: '', status: '', q: '' });
  const [data, setData] = useState(null);
  const [limit, setLimit] = useState(100);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const up = (patch) => { setLimit(100); setFilters((f) => ({ ...f, ...patch })); };

  const query = useMemo(() => {
    const [from, to] = periodRange(filters.period);
    const p = new URLSearchParams({ limit: String(limit) });
    if (from) { p.set('from', from); p.set('to', to); }
    for (const key of ['client_id', 'task_id', 'status', 'q']) if (filters[key]) p.set(key, filters[key]);
    return p.toString();
  }, [filters, limit]);

  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => api('GET', `/api/entries?${query}`).then((d) => alive && setData(d)).catch(() => {}), filters.q ? 200 : 0);
    return () => { alive = false; clearTimeout(t); };
  }, [query, s.rev]);

  const days = useMemo(() => {
    const groups = [];
    for (const e of data?.entries || []) {
      const last = groups[groups.length - 1];
      if (last && last.date === e.date) { last.entries.push(e); last.minutes += e.minutes; }
      else groups.push({ date: e.date, entries: [e], minutes: e.minutes });
    }
    return groups;
  }, [data]);

  const sum = s.summary;
  const needsSetup = !s.clients.length || !s.tasks.length;
  const today = new Date();

  return html`
    <div class="page">
      <div class="page-head">
        <div>
          <h1>Zeiten</h1>
          <div class="sub">${today.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
        </div>
        <span class="spacer"></span>
        <a class="btn" href=${`/api/export.csv?${query.replace(/limit=\d+&?/, '')}`} title="Aktuelle Auswahl als CSV"><${Icon} name="download" /><span class="long">CSV</span></a>
        <button class="btn dark" onClick=${() => { setAdding(true); setEditing(null); }}><${Icon} name="plus" />Zeit eintragen</button>
      </div>

      ${sum && html`
        <div class="stats">
          <div class="card stat"><h3>Heute</h3><div class="stat-value">${hm(sum.today.minutes)}</div><div class="stat-sub">${money(sum.today.amount_cents)}</div></div>
          <div class="card stat"><h3>Diese Woche</h3><div class="stat-value">${hm(sum.week.minutes)}</div><div class="stat-sub">${money(sum.week.amount_cents)}</div></div>
          <div class="card stat"><h3>${MONTHS_LONG[today.getMonth()]}</h3><div class="stat-value">${hm(sum.month.minutes)}</div><div class="stat-sub">${money(sum.month.amount_cents)}</div></div>
          <a class="card stat money" href="#/abrechnen">
            <h3>Noch nicht abgerechnet</h3>
            <div class="stat-value">${money0(sum.unbilled.amount_cents)}</div>
            <div class="stat-sub row" style="gap:6px">${hm(sum.unbilled.minutes)} Std<span class="spacer"></span>${sum.unbilled.count > 0 && html`<span class="stat-cta">Abrechnen<${Icon} name="right" /></span>`}</div>
          </a>
        </div>
        <${Overview} summary=${sum} year=${s.summaryYear} onYear=${(y) => loadSummary(y)} />`}

      ${adding && html`<div class="card"><${EntryForm} onDone=${() => setAdding(false)} /></div>`}

      <div class="filters">
        <select class="select" value=${filters.period} onChange=${(e) => up({ period: e.target.value })} aria-label="Zeitraum">
          ${PERIODS.map(([key, label]) => html`<option value=${key}>${label}</option>`)}
        </select>
        <select class="select" value=${filters.client_id} onChange=${(e) => up({ client_id: e.target.value })} aria-label="Kunde filtern">
          <option value="">Alle Kunden</option>
          ${s.clients.map((c) => html`<option value=${c.id}>${c.name}</option>`)}
        </select>
        <select class="select" value=${filters.task_id} onChange=${(e) => up({ task_id: e.target.value })} aria-label="Aufgabe filtern">
          <option value="">Alle Aufgaben</option>
          ${s.tasks.map((t) => html`<option value=${t.id}>${t.name}</option>`)}
        </select>
        <select class="select" value=${filters.status} onChange=${(e) => up({ status: e.target.value })} aria-label="Status filtern">
          <option value="">Jeder Status</option>
          <option value="unbilled">Offen</option>
          <option value="billed">Abgerechnet</option>
          <option value="nonbillable">Nicht abrechenbar</option>
        </select>
        <div class="search"><${Icon} name="search" /><input class="input" placeholder="Suchen …" value=${filters.q} onInput=${(e) => up({ q: e.target.value })} /></div>
        <span class="spacer"></span>
        ${data && html`<span class="totals-line"><b>${hm(data.totals.minutes)}</b> Std · <b>${money(data.totals.amount_cents)}</b> · ${data.totals.count} ${data.totals.count === 1 ? 'Eintrag' : 'Einträge'}</span>`}
      </div>

      ${data && !days.length && html`
        <div class="card">
          ${needsSetup
            ? html`<${Empty} icon="clock" title="Willkommen bei Stundenwerk">
                Lege zuerst eine <a href="#/firmen">Firma</a>, einen <a href="#/kunden">Kunden</a> und eine <a href="#/aufgaben">Aufgabe mit Stundensatz</a> an –<br />
                dann kannst du oben den Timer starten oder Zeiten nachtragen.<//>`
            : html`<${Empty} icon="clock" title="Keine Zeiten gefunden">Starte oben den Timer oder trage eine Zeit von Hand ein.<//>`}
        </div>`}

      <div class="days">${days.map((day) => html`
        <div class="card day" key=${day.date}>
          <div class="day-head"><b>${dayLabel(day.date)}</b><span class="num">${hm(day.minutes)}</span></div>
          ${day.entries.map((e) => editing === e.id
            ? html`<${EntryForm} key=${`f${e.id}`} entry=${e} onDone=${() => setEditing(null)} />`
            : html`
              <div key=${e.id} class=${`entry ${e.invoice_id ? 'locked' : ''}`} tabindex="0"
                onClick=${() => { if (e.invoice_id) location.hash = `#/rechnungen/${e.invoice_id}`; else { setEditing(e.id); setAdding(false); } }}
                onKeyDown=${(ev) => ev.key === 'Enter' && ev.currentTarget.click()}>
                <i class="dot" style=${`background:${e.task_color}`}></i>
                <div style="min-width:0">
                  <div><span class="entry-task">${e.task_name}</span> <span class="entry-client">· ${e.client_name}</span></div>
                  ${e.description && html`<div class="entry-desc">${e.description}</div>`}
                </div>
                <div class="badge-cell"><${EntryBadge} e=${e} /></div>
                <div class="entry-dur">${hm(e.minutes)}</div>
                <div class="entry-amt">${e.state === 'nonbillable' ? '–' : money(e.amount_cents)}</div>
                <div class="entry-edit"><${Icon} name=${e.invoice_id ? 'lock' : 'pencil'} /></div>
              </div>`)}
        </div>`)}</div>

      ${data && data.entries.length < data.totals.count && html`
        <div class="more"><button class="btn" onClick=${() => setLimit(limit + 200)}>Weitere laden (${data.totals.count - data.entries.length})</button></div>`}
    </div>`;
}
