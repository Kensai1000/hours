import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';

let app, base, cookie;

async function api(method, path, body, { raw = false } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (raw) return res;
  const data = await res.json();
  return { status: res.status, data, res };
}

before(async () => {
  app = createApp({ dataDir: ':memory:', password: 'geheim' });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(() => app.close());

test('API ist ohne Anmeldung gesperrt', async () => {
  assert.equal((await api('GET', '/api/bootstrap')).status, 401);
  assert.equal((await api('POST', '/api/login', { password: 'falsch' })).status, 401);
  const ok = await api('POST', '/api/login', { password: 'geheim' });
  assert.equal(ok.status, 200);
  cookie = ok.res.headers.get('set-cookie').split(';')[0];
  assert.equal((await api('GET', '/api/bootstrap')).status, 200);
});

let business, client, other, pm, dev;

test('Stammdaten und Stundensätze je Kunde', async () => {
  business = (await api('POST', '/api/businesses', { name: 'Pacific Sol LLC', invoice_prefix: 'PS-', next_invoice_no: 39, terms_days: 14 })).data;
  pm = (await api('POST', '/api/tasks', { name: 'Project Management', rate_cents: 10000 })).data;
  dev = (await api('POST', '/api/tasks', { name: 'Development', rate_cents: 15000 })).data;
  client = (await api('POST', '/api/clients', { name: 'Soul Light Rising LLC', business_id: business.id })).data.client;
  other = (await api('POST', '/api/clients', { name: 'Anderer Kunde', rates: [{ task_id: pm.id, rate_cents: 12500 }] })).data.client;
  const a = (await api('POST', '/api/entries', { date: '2026-01-15', minutes: 60, task_id: pm.id, client_id: client.id })).data;
  const b = (await api('POST', '/api/entries', { date: '2026-01-15', minutes: 60, task_id: pm.id, client_id: other.id })).data;
  assert.equal(a.rate_cents, 10000);
  assert.equal(a.business_id, business.id, 'Firma wird vom Kunden übernommen');
  assert.equal(b.rate_cents, 12500, 'kundenspezifischer Satz gewinnt');
  await api('DELETE', `/api/entries/${b.id}`);
});

test('Rechnung sperrt Zeiten – keine Doppelabrechnung', async () => {
  const ids = [];
  for (const [date, minutes, task] of [['2026-01-16', 20, pm], ['2026-02-24', 15, pm], ['2026-04-24', 120, dev]]) {
    ids.push((await api('POST', '/api/entries', { date, minutes, task_id: task.id, client_id: client.id, description: 'Notiz' })).data.id);
  }
  const all = (await api('GET', `/api/entries?client_id=${client.id}&status=unbilled`)).data;
  assert.equal(all.totals.count, 4);
  const entryIds = all.entries.map((e) => e.id);

  const preview = (await api('POST', '/api/invoices/preview', { client_id: client.id, business_id: business.id, entry_ids: entryIds, issue_date: '2026-12-05' })).data;
  assert.equal(preview.number, 'PS-39');
  assert.equal(preview.due_date, '2026-12-19');
  // 1h*100 + 0.33h*100 + 0.25h*100 + 2h*150
  assert.equal(preview.total_cents, 10000 + 3300 + 2500 + 30000);

  const created = await api('POST', '/api/invoices', { client_id: client.id, business_id: business.id, entry_ids: entryIds, issue_date: '2026-12-05' });
  assert.equal(created.status, 200);
  const invoice = created.data;
  assert.equal(invoice.items.length, 4);
  assert.equal(invoice.entries.length, 4);

  // zweite Rechnung mit denselben Zeiten -> abgelehnt, nichts wird angelegt
  const again = await api('POST', '/api/invoices', { client_id: client.id, business_id: business.id, entry_ids: [entryIds[0]], issue_date: '2026-12-05' });
  assert.equal(again.status, 409);
  assert.equal((await api('GET', '/api/invoices')).data.invoices.length, 1);

  // abgerechnete Zeiten sind gesperrt
  assert.equal((await api('PUT', `/api/entries/${entryIds[0]}`, { minutes: 999 })).status, 409);
  assert.equal((await api('DELETE', `/api/entries/${entryIds[0]}`)).status, 409);
  assert.equal((await api('GET', `/api/entries?client_id=${client.id}&status=unbilled`)).data.totals.count, 0);
  assert.equal((await api('GET', '/api/summary?year=2026&today=2026-12-05')).data.unbilled.count, 0);

  // nächste Nummer zählt weiter
  const boot = (await api('GET', '/api/bootstrap')).data;
  assert.equal(boot.businesses[0].next_invoice_no, 40);

  // Status
  assert.equal((await api('PATCH', `/api/invoices/${invoice.id}`, { status: 'paid' })).data.status, 'paid');

  // Storno gibt Zeiten wieder frei
  const voided = (await api('POST', `/api/invoices/${invoice.id}/void`)).data;
  assert.equal(voided.status, 'void');
  assert.equal((await api('GET', `/api/entries?client_id=${client.id}&status=unbilled`)).data.totals.count, 4);

  // gruppiert nach Aufgabe + Zusatzposition + Rabatt
  const grouped = (await api('POST', '/api/invoices', {
    client_id: client.id, business_id: business.id, entry_ids: entryIds, issue_date: '2026-12-05', grouping: 'task',
    extra_items: [{ title: 'Hosting', quantity: 1, unit_cents: 5000 }], discount_cents: 1000,
  })).data;
  assert.equal(grouped.number, 'PS-40');
  assert.equal(grouped.items.length, 3);
  // PM: 95 min = 1.58h -> 158.00 ; Dev 2h -> 300 ; Hosting 50 ; -10
  assert.equal(grouped.total_cents, 15800 + 30000 + 5000 - 1000);

  // Löschen der letzten Rechnung gibt Nummer und Zeiten zurück
  assert.equal((await api('DELETE', `/api/invoices/${grouped.id}`)).status, 200);
  assert.equal((await api('GET', '/api/bootstrap')).data.businesses[0].next_invoice_no, 40);
  assert.equal((await api('GET', `/api/entries?client_id=${client.id}&status=unbilled`)).data.totals.count, 4);
});

test('Rechnungssprache kommt vom Kunden – Englisch, außer Deutsch ist hinterlegt', async () => {
  const [entry] = (await api('GET', `/api/entries?client_id=${client.id}&status=unbilled`)).data.entries;
  const preview = async () => (await api('POST', '/api/invoices/preview', { client_id: client.id, business_id: business.id, entry_ids: [entry.id], issue_date: '2026-12-05' })).data;
  assert.equal(client.language, 'en');
  assert.equal((await preview()).language, 'en');
  // The business no longer decides the language.
  await api('PUT', `/api/businesses/${business.id}`, { language: 'de' });
  assert.equal((await preview()).language, 'en');
  const german = (await api('PUT', `/api/clients/${client.id}`, { language: 'de' })).data.client;
  assert.equal(german.language, 'de');
  assert.equal((await preview()).language, 'de');
  assert.equal((await api('PUT', `/api/clients/${client.id}`, { name: client.name })).data.client.language, 'de', 'bleibt beim Speichern erhalten');
  assert.equal((await api('PUT', `/api/clients/${client.id}`, { language: 'en' })).data.client.language, 'en');
});

test('Fremde Einträge und nicht abrechenbare Zeiten können nicht berechnet werden', async () => {
  const foreign = (await api('POST', '/api/entries', { date: '2026-03-01', minutes: 30, task_id: pm.id, client_id: other.id })).data;
  const r1 = await api('POST', '/api/invoices', { client_id: client.id, business_id: business.id, entry_ids: [foreign.id], issue_date: '2026-12-05' });
  assert.equal(r1.status, 400);
  await api('PUT', `/api/entries/${foreign.id}`, { state: 'external' });
  const r2 = await api('POST', '/api/invoices', { client_id: other.id, business_id: business.id, entry_ids: [foreign.id], issue_date: '2026-12-05' });
  assert.equal(r2.status, 409);
});

test('Timer erzeugt einen Eintrag', async () => {
  const started = new Date(Date.now() - 50 * 60000).toISOString();
  assert.equal((await api('POST', '/api/timer/start', { started_at: started })).status, 200);
  assert.equal((await api('POST', '/api/timer/start', {})).status, 409);
  assert.equal((await api('POST', '/api/timer/stop', { date: '2026-12-05' })).status, 400, 'Kunde/Aufgabe fehlen');
  await api('PATCH', '/api/timer', { task_id: pm.id, client_id: client.id, description: 'Call' });
  const stopped = (await api('POST', '/api/timer/stop', { date: '2026-12-05' })).data;
  assert.equal(stopped.entry.minutes, 50);
  assert.equal(stopped.entry.description, 'Call');
  assert.equal((await api('GET', '/api/bootstrap')).data.timer, null);
});

test('Import, Export und Backup', async () => {
  const imp = await api('POST', '/api/import', { rows: [
    { date: '2025-11-01', minutes: 90, task: 'project management', client: 'Neukunde GmbH', description: 'Alt', state: 'external' },
    { date: '2025-11-02', minutes: 30, task: 'Beratung', client: 'Neukunde GmbH' },
  ] });
  assert.deepEqual(imp.data, { entries: 2, clients: 1, tasks: 1 });
  const bad = await api('POST', '/api/import', { rows: [{ date: '2025-13-01', minutes: 5, task: 'x', client: 'y' }] });
  assert.equal(bad.status, 400);
  const csv = await (await api('GET', '/api/export.csv?from=2025-01-01&to=2025-12-31', null, { raw: true })).text();
  assert.equal(csv.trim().split('\r\n').length, 3);
  const backup = await api('GET', '/api/backup', null, { raw: true });
  assert.equal(Buffer.from(await backup.arrayBuffer()).subarray(0, 15).toString(), 'SQLite format 3');
});

test('Cross-Site-Schreibzugriffe werden abgelehnt', async () => {
  const res = await fetch(base + '/api/tasks', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: 'https://evil.example' },
    body: JSON.stringify({ name: 'x' }),
  });
  assert.equal(res.status, 403);
});

test('Tägliche Sicherung wird angelegt und alte werden aufgeräumt', async () => {
  const { mkdtempSync, readdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'sw-test-'));
  const second = createApp({ dataDir: dir, password: 'x' });
  try {
    const backups = join(dir, 'backups');
    second.dailyBackup();
    for (let d = 1; d <= 20; d++) writeFileSync(join(backups, `stundenwerk-2020-01-${String(d).padStart(2, '0')}.db`), '');
    second.dailyBackup();
    const files = readdirSync(backups);
    assert.equal(files.length, 14);
    assert.ok(files.includes(`stundenwerk-${new Date().toISOString().slice(0, 10)}.db`));
  } finally {
    second.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Anmeldung wird nach zu vielen Fehlversuchen gebremst', async () => {
  const guarded = createApp({ dataDir: ':memory:', password: 'richtig' });
  await new Promise((r) => guarded.server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${guarded.server.address().port}/api/login`;
  const tryLogin = (password) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) }).then((r) => r.status);
  try {
    for (let i = 0; i < 8; i++) assert.equal(await tryLogin('falsch'), 401);
    assert.equal(await tryLogin('richtig'), 429, 'auch das richtige Passwort wird jetzt abgewiesen');
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'null' }, body: '{}' });
    assert.equal(res.status, 403);
  } finally {
    await guarded.close();
  }
});

test('Cloudflare Access: nur mit gültigem Token, ohne Passwort', async () => {
  const { generateKeyPairSync, createSign } = await import('node:crypto');
  const team = 'team.cloudflareaccess.com';
  const good = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const foreign = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...good.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' };
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const token = (claims = {}, { key = good.privateKey, kid = 'k1', alg = 'RS256' } = {}) => {
    const input = `${b64({ alg, kid, typ: 'JWT' })}.${b64({
      iss: `https://${team}`, aud: ['app-aud'], email: 'Ich@Example.com', iat: now, nbf: now, exp: now + 600, ...claims,
    })}`;
    return `${input}.${createSign('RSA-SHA256').update(input).sign(key).toString('base64url')}`;
  };

  const guarded = createApp({
    dataDir: ':memory:',
    access: { teamDomain: `https://${team}/`, aud: 'app-aud', emails: ['ich@example.com'], fetchKeys: async () => [jwk] },
  });
  await new Promise((r) => guarded.server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${guarded.server.address().port}`;
  const get = (path, jwt) => fetch(url + path, { headers: jwt ? { 'Cf-Access-Jwt-Assertion': jwt } : {} });
  try {
    assert.equal((await get('/healthz')).status, 200);
    assert.equal((await get('/')).status, 403, 'Seite ohne Token gesperrt');
    assert.equal((await get('/api/session')).status, 401);
    assert.equal((await get('/api/bootstrap')).status, 401);

    assert.equal((await get('/', token())).status, 200);
    const session = await (await get('/api/session', token())).json();
    assert.deepEqual(
      { authenticated: session.authenticated, mode: session.mode, email: session.email },
      { authenticated: true, mode: 'access', email: 'ich@example.com' },
    );
    assert.equal((await get('/api/bootstrap', token())).status, 200);

    const rejected = {
      'abgelaufen': token({ exp: now - 10 }),
      'falsches Team': token({ iss: 'https://anderes.cloudflareaccess.com' }),
      'falsche Anwendung': token({ aud: ['andere-app'] }),
      'fremde Adresse': token({ email: 'fremd@example.com' }),
      'fremder Schlüssel': token({}, { key: foreign.privateKey }),
      'unbekannte Schlüssel-ID': token({}, { kid: 'k2' }),
      'ohne Signatur': `${token().split('.').slice(0, 2).join('.')}.`,
      'alg none': `${b64({ alg: 'none', kid: 'k1' })}.${b64({ iss: `https://${team}`, aud: ['app-aud'], email: 'ich@example.com', exp: now + 600 })}.`,
      'Unsinn': 'kein.token',
    };
    for (const [label, jwt] of Object.entries(rejected)) {
      assert.equal((await get('/api/bootstrap', jwt)).status, 401, label);
    }

    const login = await fetch(`${url}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': token() },
      body: JSON.stringify({ password: 'egal' }),
    });
    assert.equal(login.status, 400, 'kein Passwort-Login im Access-Modus');
  } finally {
    await guarded.close();
  }

  assert.throws(() => createApp({ dataDir: ':memory:' }), /Keine Anmeldung konfiguriert/);
});
