import { html, useEffect, useState, useRef } from './lib.js';
import { state, set, api, attempt, bump, useStore, remember, byId, toast } from './store.js';
import { clock, hm, isoDate } from './format.js';
import { Icon, ClientSelect, TaskSelect, Modal, Field, confirmDialog } from './ui.js';

const validId = (list, id) => (byId(list, id) && !byId(list, id).archived ? id : null);

export function TimerBar() {
  const s = useStore();
  const running = Boolean(s.timer);
  const [draft, setDraft] = useState(() => ({
    description: '',
    client_id: remember('last-client') ?? null,
    task_id: remember('last-task') ?? null,
  }));
  const [desc, setDesc] = useState('');
  const [now, setNow] = useState(Date.now());
  const [editStart, setEditStart] = useState(false);
  const [busy, setBusy] = useState(false);
  const saveTimer = useRef(null);

  // Keep the local description in sync when the timer changes elsewhere.
  useEffect(() => { if (running) setDesc(s.timer.description); }, [s.timer?.started_at]);

  useEffect(() => {
    if (!running) { document.title = 'Stundenwerk'; return undefined; }
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [running]);

  const elapsed = running ? now + s.clockSkew - new Date(s.timer.started_at).getTime() : 0;
  useEffect(() => { if (running) document.title = `${clock(elapsed)} · Stundenwerk`; }, [Math.floor(elapsed / 1000), running]);

  const current = running
    ? s.timer
    : { ...draft, client_id: validId(s.clients, draft.client_id), task_id: validId(s.tasks, draft.task_id) };

  const patch = async (fields) => {
    if (!running) {
      setDraft((d) => ({ ...d, ...fields }));
      if ('client_id' in fields) remember('last-client', fields.client_id);
      if ('task_id' in fields) remember('last-task', fields.task_id);
      return;
    }
    const res = await attempt(() => api('PATCH', '/api/timer', fields));
    if (res) set({ timer: res.timer });
  };

  const onDesc = (value) => {
    if (!running) { setDraft((d) => ({ ...d, description: value })); return; }
    setDesc(value);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => patch({ description: value }), 500);
  };

  const start = async () => {
    setBusy(true);
    const res = await attempt(() => api('POST', '/api/timer/start', {
      description: draft.description, client_id: current.client_id, task_id: current.task_id,
    }));
    setBusy(false);
    if (res) { set({ timer: res.timer }); setDesc(res.timer.description); }
  };

  const stop = async () => {
    if (!s.timer.client_id || !s.timer.task_id) {
      toast('Bitte Kunde und Aufgabe wählen, dann stoppen.', 'err');
      return;
    }
    clearTimeout(saveTimer.current);
    setBusy(true);
    const res = await attempt(() => api('POST', '/api/timer/stop', {
      description: desc, date: isoDate(new Date(new Date(s.timer.started_at).getTime() - s.clockSkew)),
    }));
    setBusy(false);
    if (!res) return;
    set({ timer: null });
    setDraft((d) => ({ ...d, description: '', client_id: res.entry.client_id, task_id: res.entry.task_id }));
    remember('last-client', res.entry.client_id);
    remember('last-task', res.entry.task_id);
    toast(`${hm(res.entry.minutes)} Std für ${res.entry.client_name} gespeichert`);
    bump();
  };

  const discard = async () => {
    const ok = await confirmDialog({ title: 'Timer verwerfen?', text: `Die laufende Zeit (${clock(elapsed)}) wird nicht gespeichert.`, confirm: 'Verwerfen', danger: true });
    if (!ok) return;
    clearTimeout(saveTimer.current);
    const res = await attempt(() => api('DELETE', '/api/timer'));
    if (res) set({ timer: null });
  };

  const since = running ? new Date(new Date(s.timer.started_at).getTime() - s.clockSkew) : null;

  return html`
    <div class=${`timer no-print ${running ? 'running' : ''}`}>
      ${running && html`<span class="pulse"></span>`}
      <input class="timer-desc" placeholder="Woran arbeitest du gerade?" value=${running ? desc : draft.description}
        onInput=${(e) => onDesc(e.target.value)}
        onKeyDown=${(e) => e.key === 'Enter' && !running && start()} />
      <${ClientSelect} value=${current.client_id} onChange=${(id) => patch({ client_id: id })} />
      <${TaskSelect} value=${current.task_id} onChange=${(id) => patch({ task_id: id })} />
      ${running && html`
        <button class="timer-since" title="Startzeit ändern" onClick=${() => setEditStart(true)}>
          seit ${since.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}
        </button>`}
      <span class="timer-clock">${running ? clock(elapsed) : '0:00:00'}</span>
      ${running
        ? html`<button class="timer-go" onClick=${stop} disabled=${busy}><${Icon} name="stop" />Stopp</button>
               <button class="timer-x" onClick=${discard} title="Timer verwerfen" aria-label="Timer verwerfen"><${Icon} name="x" /></button>`
        : html`<button class="timer-go" onClick=${start} disabled=${busy}><${Icon} name="play" />Start</button>`}
    </div>
    ${editStart && running && html`<${StartEditor} since=${since} onClose=${() => setEditStart(false)} />`}`;
}

function StartEditor({ since, onClose }) {
  const pad = (n) => String(n).padStart(2, '0');
  const [value, setValue] = useState(`${isoDate(since)}T${pad(since.getHours())}:${pad(since.getMinutes())}`);
  const save = async () => {
    const local = new Date(value);
    if (Number.isNaN(local.getTime())) return;
    const res = await attempt(() => api('PATCH', '/api/timer', { started_at: new Date(local.getTime() + state.clockSkew).toISOString() }), 'Startzeit geändert');
    if (res) { set({ timer: res.timer }); onClose(); }
  };
  return html`
    <${Modal} narrow title="Startzeit ändern" onClose=${onClose} onSubmit=${save}
      footer=${html`<button type="button" class="btn ghost" onClick=${onClose}>Abbrechen</button><button class="btn primary">Übernehmen</button>`}>
      <${Field} label="Timer läuft seit" hint="Praktisch, wenn du den Start vergessen hast.">
        <input class="input" type="datetime-local" value=${value} max=${`${isoDate()}T23:59`} onInput=${(e) => setValue(e.target.value)} />
      <//>
    <//>`;
}
