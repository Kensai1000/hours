import { html, render, useEffect, useState } from './lib.js';
import { state, set, api, useStore, loadBootstrap, loadSummary } from './store.js';
import { money0 } from './format.js';
import { Icon, Dialogs } from './ui.js';
import { TimerBar } from './timer.js';
import { TimesView } from './views/times.js';
import { BillView, BuilderView } from './views/bill.js';
import { InvoicesView, InvoiceView } from './views/invoices.js';
import { ClientsView, TasksView, BusinessesView } from './views/masters.js';
import { SettingsView } from './views/settings.js';

const NAV = [
  { href: '#/', icon: 'clock', label: 'Zeiten', match: /^#?\/?$/ },
  { href: '#/abrechnen', icon: 'cash', label: 'Abrechnen', match: /^#\/abrechnen/, pill: true },
  { href: '#/rechnungen', icon: 'receipt', label: 'Rechnungen', match: /^#\/rechnungen/ },
  { group: 'Stammdaten' },
  { href: '#/kunden', icon: 'users', label: 'Kunden', match: /^#\/kunden/ },
  { href: '#/aufgaben', icon: 'tag', label: 'Aufgaben', match: /^#\/aufgaben/, desktopOnly: true },
  { href: '#/firmen', icon: 'building', label: 'Firmen', match: /^#\/firmen/, desktopOnly: true },
  { href: '#/einstellungen', icon: 'settings', label: 'Einstellungen', short: 'Mehr', match: /^#\/(einstellungen|aufgaben|firmen)/ },
];

function useHash() {
  const [hash, setHash] = useState(location.hash || '#/');
  useEffect(() => {
    const on = () => { setHash(location.hash || '#/'); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

function Login() {
  const s = useStore();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('POST', '/api/login', { password });
      await loadBootstrap();
      set({ auth: true });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  if (s.authMode === 'access') {
    // Signed in via Cloudflare Access: reloading sends the browser through the login again.
    return html`
      <div class="login">
        <div class="login-card">
          <div class="brand"><span class="brand-mark"></span>Stundenwerk</div>
          <p>Deine Anmeldung ist abgelaufen.</p>
          <button class="btn primary" onClick=${() => location.reload()}>Neu anmelden</button>
        </div>
      </div>`;
  }
  return html`
    <div class="login">
      <form class="login-card" onSubmit=${submit}>
        <div class="brand"><span class="brand-mark"></span>Stundenwerk</div>
        <p>Zeiten erfassen. Sauber abrechnen.</p>
        <input class="input" type="password" autocomplete="current-password" placeholder="Passwort" value=${password} autofocus
          onInput=${(e) => { setPassword(e.target.value); setError(''); }} aria-label="Passwort" />
        <button class="btn primary" disabled=${busy || !password}>Anmelden</button>
        <div class="login-err">${error}</div>
      </form>
    </div>`;
}

function Shell() {
  const s = useStore();
  const hash = useHash();
  const [theme, setTheme] = useState(document.documentElement.dataset.theme);

  useEffect(() => { loadSummary().catch(() => {}); }, [s.rev]);
  useEffect(() => {
    // Pick up a timer started on another device when the tab regains focus.
    const refresh = () => document.visibilityState === 'visible' && loadBootstrap().catch(() => {});
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, []);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('sw-theme', next); } catch { /* ignore */ }
    setTheme(next);
  };
  const logout = async () => {
    if (s.authMode === 'access') {
      location.href = '/cdn-cgi/access/logout';
      return;
    }
    await api('POST', '/api/logout', {}).catch(() => {});
    set({ auth: false, ready: false });
  };

  let view;
  let m;
  if ((m = /^#\/abrechnen\/(\d+)/.exec(hash))) view = html`<${BuilderView} key=${m[1]} clientId=${Number(m[1])} />`;
  else if (/^#\/abrechnen/.test(hash)) view = html`<${BillView} />`;
  else if ((m = /^#\/rechnungen\/(\d+)/.exec(hash))) view = html`<${InvoiceView} key=${m[1]} id=${Number(m[1])} />`;
  else if (/^#\/rechnungen/.test(hash)) view = html`<${InvoicesView} />`;
  else if (/^#\/kunden/.test(hash)) view = html`<${ClientsView} />`;
  else if (/^#\/aufgaben/.test(hash)) view = html`<${TasksView} />`;
  else if (/^#\/firmen/.test(hash)) view = html`<${BusinessesView} />`;
  else if (/^#\/einstellungen/.test(hash)) view = html`<${SettingsView} onLogout=${logout} />`;
  else view = html`<${TimesView} />`;

  const unbilled = s.summary?.unbilled.amount_cents || 0;
  return html`
    <div class="app">
      <aside class="rail no-print">
        <a class="brand" href="#/" style="color:inherit;text-decoration:none"><span class="brand-mark"></span>Stundenwerk</a>
        <nav class="rail-nav">
          ${NAV.map((n) => n.group
            ? html`<div class="rail-group">${n.group}</div>`
            : html`<a class=${`rail-link ${n.match.test(hash) ? 'active' : ''}`} href=${n.href}>
                <${Icon} name=${n.icon} />${n.label}
                ${n.pill && unbilled > 0 && html`<span class="rail-pill">${money0(unbilled)}</span>`}
              </a>`)}
        </nav>
        <div class="rail-foot">
          <button onClick=${toggleTheme} title=${theme === 'dark' ? 'Helles Design' : 'Dunkles Design'} aria-label="Design wechseln"><${Icon} name=${theme === 'dark' ? 'sun' : 'moon'} /></button>
          ${!s.authDisabled && html`<button onClick=${logout} title="Abmelden" aria-label="Abmelden"><${Icon} name="logout" /></button>`}
        </div>
      </aside>
      <main class="main">
        <${TimerBar} />
        ${view}
      </main>
      <nav class="tabbar no-print">
        ${NAV.filter((n) => n.href && !n.desktopOnly).map((n) => html`
          <a class=${n.match.test(hash) ? 'active' : ''} href=${n.href}><${Icon} name=${n.icon} />${n.short || n.label}</a>`)}
      </nav>
    </div>`;
}

function App() {
  const s = useStore();
  useEffect(() => {
    api('GET', '/api/session')
      .then(async (session) => {
        if (session.authenticated) await loadBootstrap();
        set({ auth: session.authenticated, authDisabled: session.auth_disabled, authMode: session.mode, email: session.email });
      })
      .catch(() => set({ auth: false }));
  }, []);
  if (s.auth == null) return html`<div class="boot">Stundenwerk lädt …</div>`;
  return html`
    ${s.auth && s.ready ? html`<${Shell} />` : html`<${Login} />`}
    <${Dialogs} />`;
}

render(html`<${App} />`, document.getElementById('app'));
