import { html, useState } from '../lib.js';
import { set, api, attempt, bump, useStore, loadBootstrap, toast } from '../store.js';
import { hm, parseDuration } from '../format.js';
import { Icon, Field } from '../ui.js';

/** Minimal RFC-4180 CSV parser (handles quotes, commas/semicolons/tabs). */
function parseCsv(text) {
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const sep = [',', ';', '\t'].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

function normalDate(value) {
  const v = String(value || '').trim();
  let m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  if ((m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(v))) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v))) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`; // US m/d/y
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function normalMinutes(value) {
  const v = String(value || '').trim().toLowerCase();
  let m;
  if ((m = /^(?:(\d+)\s*hours?,?\s*)?(?:(\d+)\s*mins?)?$/.exec(v)) && (m[1] || m[2])) return Number(m[1] || 0) * 60 + Number(m[2] || 0);
  if (/^\d+[.,]\d+$/.test(v)) return Math.round(parseFloat(v.replace(',', '.')) * 60);
  return parseDuration(v);
}

const FIELDS = {
  date: ['date', 'datum'],
  duration: ['duration', 'dauer', 'hours', 'stunden', 'time', 'zeit', 'minutes', 'minuten'],
  task: ['task', 'aufgabe', 'tätigkeit', 'project', 'projekt'],
  client: ['client', 'kunde', 'customer'],
  description: ['description', 'beschreibung', 'note', 'notes', 'notiz'],
};

function Importer() {
  const [text, setText] = useState('');
  const [billed, setBilled] = useState(true);
  const [fallbackClient, setFallbackClient] = useState('');
  const [busy, setBusy] = useState(false);

  let parsed = null;
  let problem = '';
  if (text.trim()) {
    const rows = parseCsv(text.replace(/^﻿/, ''));
    const header = (rows[0] || []).map((h) => h.trim().toLowerCase());
    const col = Object.fromEntries(Object.entries(FIELDS).map(([key, names]) => [key, header.findIndex((h) => names.includes(h))]));
    if (col.date < 0 || col.duration < 0 || col.task < 0) problem = 'Kopfzeile braucht mindestens die Spalten Date, Duration und Task (Client und Description optional).';
    else {
      const minutesColumn = ['minutes', 'minuten'].includes(header[col.duration]);
      parsed = rows.slice(1).map((r, index) => {
        const date = normalDate(r[col.date]);
        const minutes = minutesColumn ? Number(r[col.duration]) : normalMinutes(r[col.duration]);
        const client = (col.client >= 0 ? r[col.client] : '').trim() || fallbackClient.trim();
        const task = (r[col.task] || '').trim();
        const error = !date ? 'Datum?' : !minutes ? 'Dauer?' : !task ? 'Aufgabe?' : !client ? 'Kunde?' : '';
        return { line: index + 2, date, minutes, task, client, description: (col.description >= 0 ? r[col.description] : '').trim(), error };
      });
    }
  }
  const good = (parsed || []).filter((r) => !r.error);
  const badRows = (parsed || []).filter((r) => r.error);

  const run = async () => {
    setBusy(true);
    const res = await attempt(() => api('POST', '/api/import', { rows: good.map((r) => ({ ...r, state: billed ? 'external' : 'open' })) }));
    setBusy(false);
    if (!res) return;
    await loadBootstrap();
    bump();
    setText('');
    toast(`${res.entries} Zeiten importiert${res.clients || res.tasks ? ` · neu angelegt: ${res.clients} Kunden, ${res.tasks} Aufgaben` : ''}`);
  };

  return html`
    <div class="card card-pad stack">
      <div><h2>Zeiten importieren</h2><p class="muted" style="margin-top:4px">Für den Umzug aus Hurdlr oder einer Tabelle: CSV einfügen oder Datei wählen. Fehlende Kunden und Aufgaben werden angelegt (Stundensatz danach unter „Aufgaben“ setzen).</p></div>
      <pre class="sample">Date,Duration,Task,Client,Description
11/24/2026,15 mins,Project Management,SOUL LIGHT RISING LLC,Kurzer Call
2026-05-24,2:00,Project Management,SOUL LIGHT RISING LLC,Neues Produkt angelegt</pre>
      <div class="row wrap">
        <label class="btn"><${Icon} name="upload" />CSV-Datei wählen
          <input type="file" accept=".csv,text/csv,text/plain" hidden onChange=${async (e) => { const file = e.target.files[0]; if (file) setText(await file.text()); e.target.value = ''; }} />
        </label>
        <span class="muted">oder hier einfügen:</span>
      </div>
      <textarea class="textarea" rows="5" style="font-family:var(--mono);font-size:12.5px" value=${text} onInput=${(e) => setText(e.target.value)} placeholder="Date,Duration,Task,Client,Description"></textarea>
      <div class="form-grid">
        <${Field} label="Kunde, falls keine Client-Spalte" cls="c6"><input class="input" value=${fallbackClient} onInput=${(e) => setFallbackClient(e.target.value)} placeholder="optional" /><//>
        <div class="field c6" style="align-content:end"><label class="check" style="height:40px"><input type="checkbox" checked=${billed} onChange=${(e) => setBilled(e.target.checked)} />Als bereits abgerechnet importieren</label></div>
      </div>
      ${problem && html`<div style="color:var(--danger)">${problem}</div>`}
      ${parsed && html`
        <div class="row wrap">
          <span><b>${good.length}</b> Zeilen bereit · ${hm(good.reduce((s, r) => s + r.minutes, 0))} Std</span>
          ${badRows.length > 0 && html`<span style="color:var(--danger)">${badRows.length} übersprungen (Zeile ${badRows.slice(0, 5).map((r) => `${r.line}: ${r.error}`).join(', ')}${badRows.length > 5 ? ' …' : ''})</span>`}
          <span class="spacer"></span>
          <button class="btn primary" disabled=${!good.length || busy} onClick=${run}><${Icon} name="upload" />${good.length} Zeiten importieren</button>
        </div>`}
    </div>`;
}

export function SettingsView({ onLogout }) {
  const s = useStore();
  const setRounding = async (value) => {
    const res = await attempt(() => api('PUT', '/api/settings', { timer_rounding: Number(value) }), 'Gespeichert');
    if (res) set({ settings: res });
  };
  return html`
    <div class="page">
      <div class="page-head"><div><h1>Einstellungen</h1></div></div>
      <div class="card list only-mobile">
        <a class="list-row" href="#/aufgaben" style="grid-template-columns:20px 1fr 18px"><${Icon} name="tag" /><b>Aufgaben & Stundensätze</b><${Icon} name="right" /></a>
        <a class="list-row" href="#/firmen" style="grid-template-columns:20px 1fr 18px"><${Icon} name="building" /><b>Firmen & Rechnungsnummern</b><${Icon} name="right" /></a>
      </div>
      <div class="card card-pad stack">
        <h2>Timer</h2>
        <div class="form-grid">
          <${Field} label="Gestoppte Zeit aufrunden" cls="c6" hint="Gilt nur für den Timer, nicht für von Hand eingetragene Zeiten.">
            <select class="select" value=${s.settings.timer_rounding} onChange=${(e) => setRounding(e.target.value)}>
              <option value="0">Nicht runden (minutengenau)</option>
              <option value="5">Auf 5 Minuten</option>
              <option value="6">Auf 6 Minuten (0,1 Std)</option>
              <option value="10">Auf 10 Minuten</option>
              <option value="15">Auf 15 Minuten</option>
              <option value="30">Auf 30 Minuten</option>
            </select>
          <//>
        </div>
      </div>
      <${Importer} />
      <div class="card card-pad stack">
        <div><h2>Export & Sicherung</h2><p class="muted" style="margin-top:4px">Deine Daten gehören dir – jederzeit vollständig herunterladbar.</p></div>
        <div class="row wrap">
          <a class="btn" href="/api/export.csv"><${Icon} name="download" />Alle Zeiten als CSV</a>
          <a class="btn" href="/api/backup"><${Icon} name="download" />Datenbank-Backup (SQLite)</a>
        </div>
      </div>
      ${!s.authDisabled && html`
        <div class="card card-pad stack">
          <h2>Sitzung</h2>
          <p class="muted">${s.authMode === 'access'
            ? html`Angemeldet über Cloudflare Access${s.email ? html` als <b>${s.email}</b>` : ''}.`
            : html`Das Passwort wird auf dem Server über <code>APP_PASSWORD</code> in der <code>.env</code> gesetzt.`}</p>
          <div><button class="btn" onClick=${onLogout}><${Icon} name="logout" />Abmelden</button></div>
        </div>`}
    </div>`;
}
