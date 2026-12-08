import { createServer } from 'node:http';
import { createReadStream, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { openDatabase, transaction } from './db.js';
import { createAuth } from './auth.js';
import { createAccessVerifier } from './access.js';
import {
  HttpError,
  addDays,
  bad,
  billedHours,
  csvCell,
  formatDate,
  int,
  isoDate,
  lineAmount,
  optInt,
  str,
} from './util.js';

const PUBLIC_DIR = resolve(fileURLToPath(new URL('../public', import.meta.url)));
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};
const TASK_COLORS = ['#0f766e', '#d97706', '#4f46e5', '#be185d', '#0369a1', '#65a30d', '#7c3aed', '#b45309'];
const DEFAULT_SETTINGS = { timer_rounding: 0 };

const AMOUNT_SQL = `CASE WHEN e.state = 'nonbillable' THEN 0 ELSE
  CAST(ROUND(ROUND(e.minutes / 60.0, 2) * COALESCE(cr.rate_cents, t.rate_cents)) AS INTEGER) END`;
const ENTRY_FROM = `
  FROM entries e
  JOIN tasks t ON t.id = e.task_id
  JOIN clients c ON c.id = e.client_id
  LEFT JOIN businesses b ON b.id = e.business_id
  LEFT JOIN client_rates cr ON cr.client_id = e.client_id AND cr.task_id = e.task_id
  LEFT JOIN invoices i ON i.id = e.invoice_id`;
const ENTRY_SELECT = `
  SELECT e.id, e.date, e.minutes, e.task_id, e.client_id, e.business_id, e.description,
         e.state, e.invoice_id, e.created_at,
         t.name AS task_name, t.color AS task_color, c.name AS client_name,
         b.name AS business_name,
         COALESCE(cr.rate_cents, t.rate_cents) AS rate_cents,
         ${AMOUNT_SQL} AS amount_cents,
         i.number AS invoice_number, i.status AS invoice_status
  ${ENTRY_FROM}`;
const UNBILLED = `e.invoice_id IS NULL AND e.state = 'open'`;

export function createApp({ dataDir, password, authDisabled = false, access = null } = {}) {
  if (!authDisabled && !password && !access) {
    throw new Error(
      'Keine Anmeldung konfiguriert. Setze ACCESS_TEAM_DOMAIN (Cloudflare Access), APP_PASSWORD oder (nur hinter eigenem Zugriffsschutz) AUTH_DISABLED=1.',
    );
  }
  const { db } = openDatabase(dataDir);
  // With Cloudflare Access the proxy signs users in; the app only verifies the token.
  const accessVerifier = access && !authDisabled ? createAccessVerifier(access) : null;
  const auth = createAuth({ db, password, disabled: authDisabled || Boolean(accessVerifier) });
  const routes = [];
  const route = (method, path, handler, { open = false } = {}) => {
    const keys = [];
    const regex = new RegExp(
      `^${path.replace(/:[a-z_]+/g, (m) => {
        keys.push(m.slice(1));
        return '(\\d+)';
      })}$`,
    );
    routes.push({ method, regex, keys, handler, open });
  };

  const one = (sql, ...params) => db.prepare(sql).get(...params);
  const all = (sql, ...params) => db.prepare(sql).all(...params);
  const run = (sql, ...params) => db.prepare(sql).run(...params);

  function mustExist(table, id, label) {
    const row = one(`SELECT * FROM ${table} WHERE id = ?`, id);
    if (!row) throw new HttpError(404, `${label} nicht gefunden`);
    return row;
  }

  function getSettings() {
    const settings = { ...DEFAULT_SETTINGS };
    for (const row of all('SELECT key, value FROM settings')) {
      try {
        settings[row.key] = JSON.parse(row.value);
      } catch {
        /* ignore malformed value */
      }
    }
    return settings;
  }

  function getTimer() {
    return one('SELECT started_at, task_id, client_id, business_id, description FROM timer WHERE id = 1') || null;
  }

  // ---------------------------------------------------------------- session
  route('GET', '/healthz', () => ({ ok: true }), { open: true });

  route('GET', '/api/session', ({ req, identity }) => ({
    authenticated: auth.isAuthenticated(req),
    auth_disabled: auth.disabled && !accessVerifier,
    mode: accessVerifier ? 'access' : auth.disabled ? 'none' : 'password',
    email: identity?.email || null,
  }), { open: true });

  route('POST', '/api/login', ({ req, res, body }) => {
    if (accessVerifier) throw new HttpError(400, 'Die Anmeldung läuft über Cloudflare Access.');
    auth.login(req, res, body.password);
    return { ok: true };
  }, { open: true });

  route('POST', '/api/logout', ({ req, res }) => {
    auth.logout(req, res);
    return { ok: true };
  }, { open: true });

  route('GET', '/api/bootstrap', () => ({
    businesses: all('SELECT * FROM businesses ORDER BY archived, name COLLATE NOCASE'),
    clients: all('SELECT * FROM clients ORDER BY archived, name COLLATE NOCASE'),
    tasks: all('SELECT * FROM tasks ORDER BY archived, name COLLATE NOCASE'),
    client_rates: all('SELECT client_id, task_id, rate_cents FROM client_rates'),
    timer: getTimer(),
    settings: getSettings(),
    server_time: new Date().toISOString(),
  }));

  // ------------------------------------------------------------- businesses
  function businessFields(body, existing = {}) {
    return {
      name: str(body.name ?? existing.name, { required: true, max: 120, name: 'Name' }),
      email: str(body.email ?? existing.email, { max: 200, name: 'E-Mail' }),
      phone: str(body.phone ?? existing.phone, { max: 60, name: 'Telefon' }),
      address: str(body.address ?? existing.address, { max: 500, name: 'Adresse' }),
      invoice_prefix: str(body.invoice_prefix ?? existing.invoice_prefix ?? 'INV-', { max: 20, name: 'Präfix' }),
      next_invoice_no: int(body.next_invoice_no ?? existing.next_invoice_no ?? 1, { min: 1, max: 99999999, name: 'Nächste Nummer' }),
      default_message: str(body.default_message ?? existing.default_message, { max: 2000, name: 'Standardtext' }),
      terms_days: int(body.terms_days ?? existing.terms_days ?? 0, { min: 0, max: 365, name: 'Zahlungsziel' }),
      archived: (body.archived ?? existing.archived) ? 1 : 0,
    };
  }

  route('POST', '/api/businesses', ({ body }) => {
    const f = businessFields(body);
    const { lastInsertRowid } = run(
      `INSERT INTO businesses (name, email, phone, address, invoice_prefix, next_invoice_no, default_message, terms_days, archived)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      f.name, f.email, f.phone, f.address, f.invoice_prefix, f.next_invoice_no, f.default_message, f.terms_days, f.archived,
    );
    return mustExist('businesses', lastInsertRowid, 'Firma');
  });

  route('PUT', '/api/businesses/:id', ({ params, body }) => {
    const f = businessFields(body, mustExist('businesses', params.id, 'Firma'));
    run(
      `UPDATE businesses SET name=?, email=?, phone=?, address=?, invoice_prefix=?, next_invoice_no=?, default_message=?, terms_days=?, archived=? WHERE id=?`,
      f.name, f.email, f.phone, f.address, f.invoice_prefix, f.next_invoice_no, f.default_message, f.terms_days, f.archived, params.id,
    );
    return mustExist('businesses', params.id, 'Firma');
  });

  route('DELETE', '/api/businesses/:id', ({ params }) => {
    mustExist('businesses', params.id, 'Firma');
    const used =
      one('SELECT 1 AS x FROM entries WHERE business_id = ? LIMIT 1', params.id) ||
      one('SELECT 1 AS x FROM invoices WHERE business_id = ? LIMIT 1', params.id);
    if (used) throw new HttpError(409, 'Firma wird noch verwendet – bitte stattdessen archivieren.');
    run('DELETE FROM businesses WHERE id = ?', params.id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- clients
  function clientFields(body, existing = {}) {
    const businessId = body.business_id === undefined ? existing.business_id ?? null : optInt(body.business_id);
    if (businessId != null) mustExist('businesses', businessId, 'Firma');
    return {
      name: str(body.name ?? existing.name, { required: true, max: 160, name: 'Name' }),
      email: str(body.email ?? existing.email, { max: 200, name: 'E-Mail' }),
      address: str(body.address ?? existing.address, { max: 500, name: 'Adresse' }),
      notes: str(body.notes ?? existing.notes, { max: 2000, name: 'Notizen' }),
      business_id: businessId,
      // Invoices are English unless the client is explicitly set to German.
      language: (body.language ?? existing.language) === 'de' ? 'de' : 'en',
      archived: (body.archived ?? existing.archived) ? 1 : 0,
    };
  }

  function saveClientRates(clientId, rates) {
    if (!Array.isArray(rates)) return;
    run('DELETE FROM client_rates WHERE client_id = ?', clientId);
    for (const r of rates) {
      if (r == null || r.rate_cents == null || r.rate_cents === '') continue;
      const taskId = int(r.task_id, { name: 'Aufgabe' });
      mustExist('tasks', taskId, 'Aufgabe');
      run('INSERT OR REPLACE INTO client_rates (client_id, task_id, rate_cents) VALUES (?, ?, ?)',
        clientId, taskId, int(r.rate_cents, { min: 0, max: 100000000, name: 'Stundensatz' }));
    }
  }

  route('POST', '/api/clients', ({ body }) => transaction(db, () => {
    const f = clientFields(body);
    const { lastInsertRowid } = run(
      'INSERT INTO clients (name, email, address, notes, business_id, language, archived) VALUES (?, ?, ?, ?, ?, ?, ?)',
      f.name, f.email, f.address, f.notes, f.business_id, f.language, f.archived,
    );
    saveClientRates(lastInsertRowid, body.rates);
    return {
      client: mustExist('clients', lastInsertRowid, 'Kunde'),
      client_rates: all('SELECT client_id, task_id, rate_cents FROM client_rates'),
    };
  }));

  route('PUT', '/api/clients/:id', ({ params, body }) => transaction(db, () => {
    const f = clientFields(body, mustExist('clients', params.id, 'Kunde'));
    run('UPDATE clients SET name=?, email=?, address=?, notes=?, business_id=?, language=?, archived=? WHERE id=?',
      f.name, f.email, f.address, f.notes, f.business_id, f.language, f.archived, params.id);
    saveClientRates(params.id, body.rates);
    return {
      client: mustExist('clients', params.id, 'Kunde'),
      client_rates: all('SELECT client_id, task_id, rate_cents FROM client_rates'),
    };
  }));

  route('DELETE', '/api/clients/:id', ({ params }) => {
    mustExist('clients', params.id, 'Kunde');
    const used =
      one('SELECT 1 AS x FROM entries WHERE client_id = ? LIMIT 1', params.id) ||
      one('SELECT 1 AS x FROM invoices WHERE client_id = ? LIMIT 1', params.id);
    if (used) throw new HttpError(409, 'Für diesen Kunden gibt es Zeiten oder Rechnungen – bitte stattdessen archivieren.');
    run('DELETE FROM clients WHERE id = ?', params.id);
    return { ok: true };
  });

  // ------------------------------------------------------------------ tasks
  function taskFields(body, existing = {}) {
    const color = body.color ?? existing.color;
    return {
      name: str(body.name ?? existing.name, { required: true, max: 120, name: 'Name' }),
      rate_cents: int(body.rate_cents ?? existing.rate_cents ?? 0, { min: 0, max: 100000000, name: 'Stundensatz' }),
      color: /^#[0-9a-fA-F]{6}$/.test(color || '')
        ? color
        : TASK_COLORS[one('SELECT COUNT(*) AS n FROM tasks').n % TASK_COLORS.length],
      archived: (body.archived ?? existing.archived) ? 1 : 0,
    };
  }

  route('POST', '/api/tasks', ({ body }) => {
    const f = taskFields(body);
    const { lastInsertRowid } = run('INSERT INTO tasks (name, rate_cents, color, archived) VALUES (?, ?, ?, ?)',
      f.name, f.rate_cents, f.color, f.archived);
    return mustExist('tasks', lastInsertRowid, 'Aufgabe');
  });

  route('PUT', '/api/tasks/:id', ({ params, body }) => {
    const f = taskFields(body, mustExist('tasks', params.id, 'Aufgabe'));
    run('UPDATE tasks SET name=?, rate_cents=?, color=?, archived=? WHERE id=?',
      f.name, f.rate_cents, f.color, f.archived, params.id);
    return mustExist('tasks', params.id, 'Aufgabe');
  });

  route('DELETE', '/api/tasks/:id', ({ params }) => {
    mustExist('tasks', params.id, 'Aufgabe');
    if (one('SELECT 1 AS x FROM entries WHERE task_id = ? LIMIT 1', params.id)) {
      throw new HttpError(409, 'Für diese Aufgabe gibt es Zeiten – bitte stattdessen archivieren.');
    }
    run('DELETE FROM tasks WHERE id = ?', params.id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- entries
  function entryFilter(query) {
    const where = [];
    const params = [];
    if (query.get('from')) { where.push('e.date >= ?'); params.push(isoDate(query.get('from'))); }
    if (query.get('to')) { where.push('e.date <= ?'); params.push(isoDate(query.get('to'))); }
    if (query.get('client_id')) { where.push('e.client_id = ?'); params.push(int(query.get('client_id'))); }
    if (query.get('task_id')) { where.push('e.task_id = ?'); params.push(int(query.get('task_id'))); }
    if (query.get('business_id')) { where.push('e.business_id = ?'); params.push(int(query.get('business_id'))); }
    const status = query.get('status');
    if (status === 'unbilled') where.push(UNBILLED);
    else if (status === 'billed') where.push(`(e.invoice_id IS NOT NULL OR e.state = 'external')`);
    else if (status === 'nonbillable') where.push(`e.state = 'nonbillable'`);
    const q = (query.get('q') || '').trim();
    if (q) {
      where.push(`(e.description LIKE ? ESCAPE '\\' OR t.name LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')`);
      const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
      params.push(like, like, like);
    }
    return { where: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
  }

  function entryFields(body, existing = {}) {
    const taskId = int(body.task_id ?? existing.task_id, { name: 'Aufgabe' });
    const clientId = int(body.client_id ?? existing.client_id, { name: 'Kunde' });
    mustExist('tasks', taskId, 'Aufgabe');
    const client = mustExist('clients', clientId, 'Kunde');
    let businessId = body.business_id === undefined ? existing.business_id : optInt(body.business_id);
    if (businessId === undefined) businessId = client.business_id;
    if (businessId != null) mustExist('businesses', businessId, 'Firma');
    const state = body.state ?? existing.state ?? 'open';
    if (!['open', 'nonbillable', 'external'].includes(state)) throw bad('Ungültiger Status');
    return {
      date: isoDate(body.date ?? existing.date),
      minutes: int(body.minutes ?? existing.minutes, { min: 1, max: 24 * 60, name: 'Dauer' }),
      task_id: taskId,
      client_id: clientId,
      business_id: businessId ?? null,
      description: str(body.description ?? existing.description, { max: 2000, name: 'Beschreibung' }),
      state,
    };
  }

  const getEntry = (id) => one(`${ENTRY_SELECT} WHERE e.id = ?`, id);

  function insertEntry(f) {
    const { lastInsertRowid } = run(
      'INSERT INTO entries (date, minutes, task_id, client_id, business_id, description, state) VALUES (?, ?, ?, ?, ?, ?, ?)',
      f.date, f.minutes, f.task_id, f.client_id, f.business_id, f.description, f.state,
    );
    return Number(lastInsertRowid);
  }

  route('GET', '/api/entries', ({ query }) => {
    const { where, params } = entryFilter(query);
    const limit = Math.min(int(query.get('limit') || '50', { min: 1 }), 500);
    const offset = int(query.get('offset') || '0', { min: 0 });
    const totals = one(
      `SELECT COUNT(*) AS count, COALESCE(SUM(e.minutes), 0) AS minutes, COALESCE(SUM(${AMOUNT_SQL}), 0) AS amount_cents
       ${ENTRY_FROM} ${where}`,
      ...params,
    );
    const entries = all(`${ENTRY_SELECT} ${where} ORDER BY e.date DESC, e.id DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
    return { entries, totals };
  });

  route('POST', '/api/entries', ({ body }) => getEntry(insertEntry(entryFields(body))));

  function assertUnlocked(entry) {
    if (entry.invoice_id != null) {
      const inv = one('SELECT number FROM invoices WHERE id = ?', entry.invoice_id);
      throw new HttpError(409, `Dieser Eintrag ist mit Rechnung ${inv?.number ?? ''} abgerechnet und gesperrt.`);
    }
  }

  route('PUT', '/api/entries/:id', ({ params, body }) => {
    const existing = mustExist('entries', params.id, 'Eintrag');
    assertUnlocked(existing);
    const f = entryFields(body, existing);
    run(
      `UPDATE entries SET date=?, minutes=?, task_id=?, client_id=?, business_id=?, description=?, state=?,
       updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND invoice_id IS NULL`,
      f.date, f.minutes, f.task_id, f.client_id, f.business_id, f.description, f.state, params.id,
    );
    return getEntry(params.id);
  });

  route('DELETE', '/api/entries/:id', ({ params }) => {
    assertUnlocked(mustExist('entries', params.id, 'Eintrag'));
    run('DELETE FROM entries WHERE id = ? AND invoice_id IS NULL', params.id);
    return { ok: true };
  });

  // ------------------------------------------------------------------ timer
  function timerFields(body, existing = {}) {
    const pick = (key, table, label) => {
      const value = body[key] === undefined ? existing[key] ?? null : optInt(body[key]);
      if (value != null) mustExist(table, value, label);
      return value;
    };
    let startedAt = existing.started_at ?? new Date().toISOString();
    if (body.started_at) {
      const t = new Date(body.started_at);
      if (Number.isNaN(t.getTime()) || t.getTime() > Date.now() + 60000) throw bad('Ungültige Startzeit');
      startedAt = t.toISOString();
    }
    return {
      started_at: startedAt,
      task_id: pick('task_id', 'tasks', 'Aufgabe'),
      client_id: pick('client_id', 'clients', 'Kunde'),
      business_id: pick('business_id', 'businesses', 'Firma'),
      description: str(body.description ?? existing.description, { max: 2000, name: 'Beschreibung' }),
    };
  }

  route('POST', '/api/timer/start', ({ body }) => {
    if (getTimer()) throw new HttpError(409, 'Es läuft bereits ein Timer.');
    const f = timerFields(body);
    run('INSERT INTO timer (id, started_at, task_id, client_id, business_id, description) VALUES (1, ?, ?, ?, ?, ?)',
      f.started_at, f.task_id, f.client_id, f.business_id, f.description);
    return { timer: getTimer() };
  });

  route('PATCH', '/api/timer', ({ body }) => {
    const existing = getTimer();
    if (!existing) throw new HttpError(404, 'Es läuft kein Timer.');
    const f = timerFields(body, existing);
    run('UPDATE timer SET started_at=?, task_id=?, client_id=?, business_id=?, description=? WHERE id=1',
      f.started_at, f.task_id, f.client_id, f.business_id, f.description);
    return { timer: getTimer() };
  });

  route('POST', '/api/timer/stop', ({ body }) => transaction(db, () => {
    const existing = getTimer();
    if (!existing) throw new HttpError(404, 'Es läuft kein Timer.');
    const f = timerFields(body, existing);
    if (f.task_id == null || f.client_id == null) throw bad('Bitte Kunde und Aufgabe wählen, bevor du stoppst.');
    let minutes = Math.max(1, Math.round((Date.now() - new Date(f.started_at).getTime()) / 60000));
    const step = Number(getSettings().timer_rounding) || 0;
    if (step > 1) minutes = Math.ceil(minutes / step) * step;
    minutes = Math.min(minutes, 24 * 60);
    const id = insertEntry(entryFields({
      date: body.date, minutes, task_id: f.task_id, client_id: f.client_id,
      business_id: f.business_id ?? undefined, description: f.description,
    }));
    run('DELETE FROM timer WHERE id = 1');
    return { entry: getEntry(id), timer: null };
  }));

  route('DELETE', '/api/timer', () => {
    run('DELETE FROM timer WHERE id = 1');
    return { timer: null };
  });

  // ---------------------------------------------------------------- summary
  route('GET', '/api/summary', ({ query }) => {
    const today = isoDate(query.get('today') || new Date().toISOString().slice(0, 10));
    const year = int(query.get('year') || today.slice(0, 4), { min: 1990, max: 2200 });
    const weekStart = isoDate(query.get('week_start') || today);
    const from = `${year}-01-01`;
    const to = `${year}-12-31`;
    const sum = (where, ...params) => one(
      `SELECT COALESCE(SUM(e.minutes), 0) AS minutes, COALESCE(SUM(${AMOUNT_SQL}), 0) AS amount_cents, COUNT(*) AS count
       ${ENTRY_FROM} WHERE ${where}`, ...params);
    return {
      year,
      years: all(`SELECT DISTINCT CAST(substr(date, 1, 4) AS INTEGER) AS y FROM entries ORDER BY y DESC`).map((r) => r.y),
      total: sum('e.date BETWEEN ? AND ?', from, to),
      today: sum('e.date = ?', today),
      week: sum('e.date BETWEEN ? AND ?', weekStart, addDays(weekStart, 6)),
      month: sum('substr(e.date, 1, 7) = ?', today.slice(0, 7)),
      months: all(
        `SELECT CAST(substr(e.date, 6, 2) AS INTEGER) AS month, SUM(e.minutes) AS minutes, SUM(${AMOUNT_SQL}) AS amount_cents
         ${ENTRY_FROM} WHERE e.date BETWEEN ? AND ? GROUP BY month ORDER BY month`, from, to),
      by_task: all(
        `SELECT t.id AS task_id, t.name, t.color, SUM(e.minutes) AS minutes, SUM(${AMOUNT_SQL}) AS amount_cents
         ${ENTRY_FROM} WHERE e.date BETWEEN ? AND ? GROUP BY t.id ORDER BY minutes DESC`, from, to),
      by_client: all(
        `SELECT c.id AS client_id, c.name, SUM(e.minutes) AS minutes, SUM(${AMOUNT_SQL}) AS amount_cents
         ${ENTRY_FROM} WHERE e.date BETWEEN ? AND ? GROUP BY c.id ORDER BY minutes DESC`, from, to),
      unbilled: sum(UNBILLED),
      unbilled_by_client: all(
        `SELECT c.id AS client_id, c.name, c.business_id, SUM(e.minutes) AS minutes, SUM(${AMOUNT_SQL}) AS amount_cents,
                COUNT(*) AS count, MIN(e.date) AS oldest, MAX(e.date) AS newest
         ${ENTRY_FROM} WHERE ${UNBILLED} GROUP BY c.id ORDER BY amount_cents DESC, minutes DESC`),
      invoices: one(
        `SELECT COALESCE(SUM(CASE WHEN status IN ('open','sent') THEN total_cents END), 0) AS outstanding_cents,
                COALESCE(SUM(CASE WHEN status IN ('open','sent') THEN 1 END), 0) AS outstanding_count,
                COALESCE(SUM(CASE WHEN status = 'paid' AND substr(COALESCE(paid_at, issue_date), 1, 4) = ? THEN total_cents END), 0) AS paid_year_cents,
                COALESCE(SUM(CASE WHEN status != 'void' AND substr(issue_date, 1, 4) = ? THEN total_cents END), 0) AS invoiced_year_cents
         FROM invoices`, String(year), String(year)),
    };
  });

  // --------------------------------------------------------------- invoices
  /**
   * Turn a request into a fully calculated invoice (no writes). Used for the
   * live preview and for the actual creation, so both always agree.
   */
  function composeInvoice(body) {
    const client = mustExist('clients', int(body.client_id, { name: 'Kunde' }), 'Kunde');
    const business = mustExist('businesses', int(body.business_id, { name: 'Firma' }), 'Firma');
    const language = ['en', 'de'].includes(body.language) ? body.language : client.language;
    const grouping = body.grouping === 'task' ? 'task' : 'entry';
    const issueDate = isoDate(body.issue_date, { name: 'Rechnungsdatum' });
    const dueDate = body.due_date
      ? isoDate(body.due_date, { name: 'Fälligkeitsdatum' })
      : addDays(issueDate, business.terms_days);
    if (dueDate < issueDate) throw bad('Fälligkeit liegt vor dem Rechnungsdatum');

    const entryIds = [...new Set((Array.isArray(body.entry_ids) ? body.entry_ids : []).map((id) => int(id, { name: 'Eintrag' })))];
    if (entryIds.length > 2000) throw bad('Zu viele Einträge für eine Rechnung');
    const entries = entryIds.length
      ? all(`${ENTRY_SELECT} WHERE e.id IN (${entryIds.map(() => '?').join(',')}) ORDER BY e.date, e.id`, ...entryIds)
      : [];
    if (entries.length !== entryIds.length) throw new HttpError(409, 'Mindestens ein Eintrag existiert nicht mehr.');
    for (const e of entries) {
      if (e.client_id !== client.id) throw bad('Ein Eintrag gehört zu einem anderen Kunden.');
      if (e.invoice_id != null) throw new HttpError(409, `Eintrag vom ${formatDate(e.date, 'de')} ist bereits abgerechnet (${e.invoice_number}).`);
      if (e.state !== 'open') throw new HttpError(409, `Eintrag vom ${formatDate(e.date, 'de')} ist nicht abrechenbar.`);
    }

    const items = [];
    if (grouping === 'entry') {
      for (const e of entries) {
        const quantity = billedHours(e.minutes);
        items.push({
          kind: 'time',
          title: `${e.task_name} · ${formatDate(e.date, language)}`,
          detail: e.description,
          quantity,
          unit_cents: e.rate_cents,
          amount_cents: lineAmount(quantity, e.rate_cents),
        });
      }
    } else {
      const groups = new Map();
      for (const e of entries) {
        const key = `${e.task_id}:${e.rate_cents}`;
        const g = groups.get(key) || { name: e.task_name, rate: e.rate_cents, minutes: 0, count: 0, first: e.date, last: e.date };
        g.minutes += e.minutes;
        g.count += 1;
        if (e.date < g.first) g.first = e.date;
        if (e.date > g.last) g.last = e.date;
        groups.set(key, g);
      }
      for (const g of groups.values()) {
        const quantity = billedHours(g.minutes);
        const range = g.first === g.last ? formatDate(g.first, language) : `${formatDate(g.first, language)} – ${formatDate(g.last, language)}`;
        const noun = language === 'de' ? (g.count === 1 ? 'Eintrag' : 'Einträge') : g.count === 1 ? 'entry' : 'entries';
        items.push({
          kind: 'time',
          title: g.name,
          detail: `${range} · ${g.count} ${noun}`,
          quantity,
          unit_cents: g.rate,
          amount_cents: lineAmount(quantity, g.rate),
        });
      }
    }

    for (const raw of Array.isArray(body.extra_items) ? body.extra_items.slice(0, 50) : []) {
      const title = str(raw.title, { max: 300, name: 'Position' });
      if (!title) continue;
      const quantity = Number(raw.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100000) throw bad('Ungültige Menge in Zusatzposition');
      const unit = int(raw.unit_cents, { min: -100000000, max: 100000000, name: 'Preis' });
      items.push({
        kind: 'custom',
        title,
        detail: str(raw.detail, { max: 1000, name: 'Details' }),
        quantity: Math.round(quantity * 100) / 100,
        unit_cents: unit,
        amount_cents: lineAmount(Math.round(quantity * 100) / 100, unit),
      });
    }
    if (!items.length) throw bad('Die Rechnung hat keine Positionen.');

    const subtotal = items.reduce((s, it) => s + it.amount_cents, 0);
    const discount = int(body.discount_cents ?? 0, { min: 0, max: 1000000000, name: 'Rabatt' });
    if (discount > Math.max(subtotal, 0)) throw bad('Rabatt ist höher als die Zwischensumme');

    const customNumber = str(body.number, { max: 40, name: 'Rechnungsnummer' });
    const number = customNumber || `${business.invoice_prefix}${business.next_invoice_no}`;

    return {
      number,
      custom_number: Boolean(customNumber),
      client,
      business,
      language,
      grouping,
      issue_date: issueDate,
      due_date: dueDate,
      message: body.message === undefined ? business.default_message : str(body.message, { max: 4000, name: 'Nachricht' }),
      items,
      entry_ids: entryIds,
      minutes: entries.reduce((s, e) => s + e.minutes, 0),
      subtotal_cents: subtotal,
      discount_cents: discount,
      total_cents: subtotal - discount,
    };
  }

  const snapshot = (row, keys) => JSON.stringify(Object.fromEntries(keys.map((k) => [k, row[k]])));

  function getInvoice(id) {
    const invoice = one('SELECT * FROM invoices WHERE id = ?', id);
    if (!invoice) throw new HttpError(404, 'Rechnung nicht gefunden');
    invoice.business = JSON.parse(invoice.business_snapshot);
    invoice.client = JSON.parse(invoice.client_snapshot);
    delete invoice.business_snapshot;
    delete invoice.client_snapshot;
    invoice.items = all('SELECT kind, title, detail, quantity, unit_cents, amount_cents FROM invoice_items WHERE invoice_id = ? ORDER BY position', id);
    invoice.entries = all(`${ENTRY_SELECT} WHERE e.invoice_id = ? ORDER BY e.date, e.id`, id);
    return invoice;
  }

  route('GET', '/api/invoices', () => ({
    invoices: all(
      `SELECT i.id, i.number, i.issue_date, i.due_date, i.status, i.total_cents, i.minutes, i.business_id, i.client_id,
              json_extract(i.client_snapshot, '$.name') AS client_name,
              json_extract(i.business_snapshot, '$.name') AS business_name
       FROM invoices i ORDER BY i.issue_date DESC, i.id DESC`),
  }));

  route('GET', '/api/invoices/:id', ({ params }) => getInvoice(params.id));

  route('POST', '/api/invoices/preview', ({ body }) => {
    const inv = composeInvoice(body);
    return { ...inv, business: undefined, client: undefined };
  });

  route('POST', '/api/invoices', ({ body }) => transaction(db, () => {
    const inv = composeInvoice(body);
    if (one('SELECT 1 AS x FROM invoices WHERE number = ?', inv.number)) {
      throw new HttpError(409, `Die Rechnungsnummer ${inv.number} ist bereits vergeben.`);
    }
    const { lastInsertRowid } = run(
      `INSERT INTO invoices (number, business_id, client_id, issue_date, due_date, language, message,
         subtotal_cents, discount_cents, total_cents, minutes, business_snapshot, client_snapshot)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      inv.number, inv.business.id, inv.client.id, inv.issue_date, inv.due_date, inv.language, inv.message,
      inv.subtotal_cents, inv.discount_cents, inv.total_cents, inv.minutes,
      snapshot(inv.business, ['name', 'email', 'phone', 'address']),
      snapshot(inv.client, ['name', 'email', 'address']),
    );
    const invoiceId = Number(lastInsertRowid);
    inv.items.forEach((it, index) => run(
      'INSERT INTO invoice_items (invoice_id, position, kind, title, detail, quantity, unit_cents, amount_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      invoiceId, index, it.kind, it.title, it.detail, it.quantity, it.unit_cents, it.amount_cents,
    ));
    // Claim the entries. The WHERE clause is the double-billing guard: an entry
    // already on another invoice is not updated and the whole invoice rolls back.
    let claimed = 0;
    for (const entryId of inv.entry_ids) {
      claimed += Number(run(
        `UPDATE entries SET invoice_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE id = ? AND invoice_id IS NULL AND state = 'open' AND client_id = ?`,
        invoiceId, entryId, inv.client.id,
      ).changes);
    }
    if (claimed !== inv.entry_ids.length) {
      throw new HttpError(409, 'Einträge wurden zwischenzeitlich geändert oder abgerechnet. Bitte neu laden.');
    }
    // Advance the counter when the number follows the business' numbering.
    const prefix = inv.business.invoice_prefix;
    if (inv.number.startsWith(prefix) && /^\d+$/.test(inv.number.slice(prefix.length))) {
      const n = Number(inv.number.slice(prefix.length));
      if (n >= inv.business.next_invoice_no) {
        run('UPDATE businesses SET next_invoice_no = ? WHERE id = ?', n + 1, inv.business.id);
      }
    }
    return getInvoice(invoiceId);
  }));

  route('PATCH', '/api/invoices/:id', ({ params, body }) => {
    const invoice = mustExist('invoices', params.id, 'Rechnung');
    if (invoice.status === 'void') throw new HttpError(409, 'Stornierte Rechnungen können nicht geändert werden.');
    const status = body.status ?? invoice.status;
    if (!['open', 'sent', 'paid'].includes(status)) throw bad('Ungültiger Status');
    const issueDate = body.issue_date ? isoDate(body.issue_date) : invoice.issue_date;
    const dueDate = body.due_date ? isoDate(body.due_date) : invoice.due_date;
    if (dueDate < issueDate) throw bad('Fälligkeit liegt vor dem Rechnungsdatum');
    const message = body.message === undefined ? invoice.message : str(body.message, { max: 4000, name: 'Nachricht' });
    const now = new Date().toISOString();
    const paidAt = status === 'paid'
      ? (body.paid_at ? `${isoDate(body.paid_at)}T12:00:00.000Z` : invoice.paid_at || now)
      : null;
    const sentAt = status === 'open' ? null : invoice.sent_at || now;
    run('UPDATE invoices SET status=?, issue_date=?, due_date=?, message=?, sent_at=?, paid_at=? WHERE id=?',
      status, issueDate, dueDate, message, sentAt, paidAt, params.id);
    return getInvoice(params.id);
  });

  const releaseEntries = (invoiceId) => run(
    `UPDATE entries SET invoice_id = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE invoice_id = ?`, invoiceId);

  route('POST', '/api/invoices/:id/void', ({ params }) => transaction(db, () => {
    const invoice = mustExist('invoices', params.id, 'Rechnung');
    if (invoice.status === 'void') return getInvoice(params.id);
    releaseEntries(params.id);
    run(`UPDATE invoices SET status = 'void', voided_at = ? WHERE id = ?`, new Date().toISOString(), params.id);
    return getInvoice(params.id);
  }));

  route('DELETE', '/api/invoices/:id', ({ params }) => transaction(db, () => {
    const invoice = mustExist('invoices', params.id, 'Rechnung');
    releaseEntries(params.id);
    run('DELETE FROM invoices WHERE id = ?', params.id);
    // Give the number back if this was the most recently issued one.
    const business = invoice.business_id && one('SELECT * FROM businesses WHERE id = ?', invoice.business_id);
    if (business && invoice.number === `${business.invoice_prefix}${business.next_invoice_no - 1}` && business.next_invoice_no > 1) {
      run('UPDATE businesses SET next_invoice_no = next_invoice_no - 1 WHERE id = ?', business.id);
    }
    return { ok: true };
  }));

  // ------------------------------------------------- settings, import/export
  route('PUT', '/api/settings', ({ body }) => {
    if (body.timer_rounding !== undefined) {
      const step = int(body.timer_rounding, { min: 0, max: 60, name: 'Rundung' });
      run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        'timer_rounding', JSON.stringify(step));
    }
    return getSettings();
  });

  route('POST', '/api/import', ({ body }) => transaction(db, () => {
    const rows = Array.isArray(body.rows) ? body.rows : [];
    if (!rows.length) throw bad('Keine Zeilen zum Importieren');
    if (rows.length > 5000) throw bad('Maximal 5000 Zeilen pro Import');
    const findOrCreate = (table, name, label) => {
      name = str(name, { required: true, max: 160, name: label });
      const existing = one(`SELECT id FROM ${table} WHERE name = ? COLLATE NOCASE`, name);
      if (existing) return { id: existing.id, created: 0 };
      if (table === 'tasks') {
        const color = TASK_COLORS[one('SELECT COUNT(*) AS n FROM tasks').n % TASK_COLORS.length];
        return { id: Number(run('INSERT INTO tasks (name, color) VALUES (?, ?)', name, color).lastInsertRowid), created: 1 };
      }
      return { id: Number(run('INSERT INTO clients (name) VALUES (?)', name).lastInsertRowid), created: 1 };
    };
    const result = { entries: 0, clients: 0, tasks: 0 };
    rows.forEach((row, index) => {
      try {
        const task = findOrCreate('tasks', row.task, 'Aufgabe');
        const client = findOrCreate('clients', row.client, 'Kunde');
        result.tasks += task.created;
        result.clients += client.created;
        insertEntry(entryFields({
          date: row.date, minutes: row.minutes, task_id: task.id, client_id: client.id,
          description: row.description ?? '', state: row.state ?? 'open',
        }));
        result.entries += 1;
      } catch (err) {
        throw new HttpError(400, `Zeile ${index + 1}: ${err.message}`);
      }
    });
    return result;
  }));

  route('GET', '/api/export.csv', ({ query, res }) => {
    const { where, params } = entryFilter(query);
    const rows = all(`${ENTRY_SELECT} ${where} ORDER BY e.date, e.id`, ...params);
    const status = (e) => e.invoice_id != null ? 'billed' : e.state === 'external' ? 'billed (external)' : e.state === 'nonbillable' ? 'non-billable' : 'unbilled';
    const lines = [
      ['Date', 'Client', 'Task', 'Business', 'Hours', 'Minutes', 'Rate (USD)', 'Amount (USD)', 'Status', 'Invoice', 'Description'].join(','),
      ...rows.map((e) => [
        e.date, e.client_name, e.task_name, e.business_name ?? '', billedHours(e.minutes).toFixed(2), e.minutes,
        (e.rate_cents / 100).toFixed(2), (e.amount_cents / 100).toFixed(2), status(e), e.invoice_number ?? '', e.description,
      ].map(csvCell).join(',')),
    ];
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="stundenwerk-zeiten-${new Date().toISOString().slice(0, 10)}.csv"`,
    });
    res.end(`﻿${lines.join('\r\n')}\r\n`);
    return undefined;
  });

  route('GET', '/api/backup', ({ res }) => {
    const file = join(tmpdir(), `stundenwerk-backup-${randomBytes(6).toString('hex')}.db`);
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.sqlite3',
      'Content-Length': statSync(file).size,
      'Content-Disposition': `attachment; filename="stundenwerk-${new Date().toISOString().slice(0, 10)}.db"`,
    });
    const stream = createReadStream(file);
    const cleanup = () => { try { unlinkSync(file); } catch { /* already gone */ } };
    stream.on('close', cleanup).on('error', cleanup).pipe(res);
    return undefined;
  });

  // ----------------------------------------------------------- http plumbing
  function securityHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
  }

  function sendJson(res, status, payload) {
    const data = JSON.stringify(payload);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(data),
      'Cache-Control': 'no-store',
    });
    res.end(data);
  }

  async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 4 * 1024 * 1024) throw new HttpError(413, 'Anfrage zu groß');
      chunks.push(chunk);
    }
    if (!size) return {};
    try {
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      throw bad('Ungültiges JSON');
    }
  }

  function serveStatic(req, res, pathname) {
    let rel = decodeURIComponent(pathname);
    if (rel === '/') rel = '/index.html';
    const file = normalize(join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR + sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const stat = statSync(file);
    const etag = `"${stat.size.toString(16)}-${Math.round(stat.mtimeMs).toString(16)}"`;
    const ext = extname(file);
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', ext === '.woff2' ? 'public, max-age=31536000, immutable' : 'no-cache');
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304);
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': stat.size });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).pipe(res);
  }

  async function handle(req, res) {
    securityHeaders(res);
    const url = new URL(req.url, 'http://localhost');
    const { pathname } = url;
    const isApi = pathname.startsWith('/api/') || pathname === '/healthz';
    let identity = null;
    if (accessVerifier && pathname !== '/healthz') {
      // Nothing is served without a valid Cloudflare Access token – not even the page itself.
      identity = await accessVerifier.identify(req);
      if (!identity) {
        if (isApi) {
          sendJson(res, 401, { error: 'Nicht angemeldet' });
        } else {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end('Kein Zugriff: Die Anmeldung über Cloudflare Access fehlt oder ist abgelaufen.');
        }
        return;
      }
    }
    if (!isApi) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405);
        res.end();
        return;
      }
      serveStatic(req, res, pathname);
      return;
    }
    try {
      let match;
      const found = routes.find((r) => r.method === req.method && (match = r.regex.exec(pathname)));
      if (!found) throw new HttpError(404, 'Unbekannter Endpunkt');
      if (req.method !== 'GET') {
        // CSRF guard: browsers send Origin on cross-site writes; it must match.
        const origin = req.headers.origin;
        if (origin) {
          let originHost = null;
          try {
            originHost = new URL(origin).host;
          } catch {
            /* "null" or malformed origin */
          }
          if (originHost !== req.headers.host) throw new HttpError(403, 'Ungültige Herkunft');
        }
        if (Number(req.headers['content-length'] || 0) > 0 && !String(req.headers['content-type'] || '').startsWith('application/json')) {
          throw new HttpError(415, 'JSON erwartet');
        }
      }
      if (!found.open && !auth.isAuthenticated(req)) throw new HttpError(401, 'Nicht angemeldet');
      const params = Object.fromEntries(found.keys.map((key, i) => [key, Number(match[i + 1])]));
      const body = req.method === 'GET' ? {} : await readBody(req);
      const result = found.handler({ req, res, params, body, query: url.searchParams, identity });
      if (result !== undefined) sendJson(res, 200, result);
    } catch (err) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.message });
      } else {
        console.error(err);
        sendJson(res, 500, { error: 'Interner Fehler' });
      }
    }
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error(err);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });

  /**
   * Daily safety copy next to the database (kept for 14 days). Protects against
   * accidental deletions; for off-site safety use the download in the settings.
   */
  function dailyBackup() {
    if (!dataDir || dataDir === ':memory:') return null;
    const dir = join(dataDir, 'backups');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `stundenwerk-${new Date().toISOString().slice(0, 10)}.db`);
    if (!existsSync(file)) db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    const old = readdirSync(dir).filter((f) => /^stundenwerk-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().slice(0, -14);
    for (const f of old) unlinkSync(join(dir, f));
    return file;
  }

  return {
    server,
    db,
    dailyBackup,
    close: () => new Promise((done) => server.close(() => { db.close(); done(); })),
  };
}
