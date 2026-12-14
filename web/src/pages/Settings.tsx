// Settings: reminder policy, quiet hours, channels, templates. Saved to the DB, so no deploy is needed.
import { useEffect, useState, FormEvent } from 'react';
import { api } from '../lib/api';
import { useAdmin, useApi } from '../lib/admin';
import { Btn, Loading } from '../components/ui';

const CHANNELS = ['whatsapp', 'sms', 'email'] as const;
const AUDIENCES = ['parent', 'student', 'cro'] as const;

export function SettingsPage() {
  const { act } = useAdmin();
  const { data, error } = useApi('/api/admin/settings');
  // Only render the forms once: later refreshes must not wipe what the admin is typing.
  const [loaded, setLoaded] = useState<any>(null);
  useEffect(() => {
    if (data && !loaded) setLoaded(data);
  }, [data, loaded]);
  if (!loaded) return <Loading error={error} />;

  return (
    <>
      <div className="page-head"><div><h1>Settings</h1><div className="muted">Changes apply to everything scheduled from now on. No deploy needed.</div></div></div>
      <SettingsForm initial={loaded.settings} />

      <h2 style={{ marginTop: 32 }}>Message templates</h2>
      <div className="hint" style={{ marginBottom: 12 }}>
        Placeholders: {['studentName', 'parentName', 'parentPhone', 'link', 'n', 'max', 'stageLabel', 'hours', 'days', 'loginPhone'].map((p) => <code key={p}>{`{{${p}}}`}</code>).reduce((a, b) => <>{a} {b}</>)}
      </div>
      <div className="grid grid-2">
        {Object.entries(loaded.templates).map(([key, t]: [string, any]) => <TemplateForm key={key} name={key} initial={t} />)}
      </div>

      <div className="card" style={{ marginTop: 32, borderColor: '#f3c7c9' }}>
        <h2>Danger zone</h2>
        <Btn className="danger" confirm="Delete all students, messages and jobs, and reset the clock?" onClick={() => act(() => api('/api/admin/reset', {}))}>
          Reset demo data
        </Btn>{' '}
        <span className="hint">Keeps settings, templates and the question tree.</span>
      </div>
    </>
  );
}

function SettingsForm({ initial }: { initial: any }) {
  const { act } = useAdmin();
  const [s, setS] = useState(initial);
  const set = (k: string, v: unknown) => setS({ ...s, [k]: v });

  const num = (key: string, label: string, hint = '') => (
    <div className="field">
      <label>{label}</label>
      <input type="number" min={0} required value={s[key]} onChange={(e) => set(key, e.target.value)} />
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
  const toggleChannel = (aud: string, c: string) => {
    const list: string[] = s.channels[aud];
    set('channels', { ...s.channels, [aud]: list.includes(c) ? list.filter((x) => x !== c) : [...list, c] });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    act(() => api('/api/admin/settings', s));
  };

  return (
    <form onSubmit={submit}>
      <div className="grid grid-3">
        <div className="card">
          <h2>Reminders</h2>
          {num('reminderIntervalHours', 'Interval (hours)')}
          {num('maxReminders', 'Max reminders per stage', 'After this, reminders stop and the CRO owns the student.')}
          {num('escalateAfter', 'Escalate to CRO at reminder #', 'CRO gets "ACTION NEEDED: call the parent".')}
          {num('linkExpiryDays', 'Link expiry (days)')}
        </div>
        <div className="card">
          <h2>Quiet hours</h2>
          {num('quietStart', 'Sending allowed from (hour, 0-23)')}
          {num('quietEnd', 'Sending stops at (hour, 0-23)')}
          <div className="field"><label>Timezone</label><input type="text" value={s.timezone} onChange={(e) => set('timezone', e.target.value)} /></div>
          {num('stuckAfterHours', 'Flag as "stuck" after (hours)')}
        </div>
        <div className="card">
          <h2>Delivery</h2>
          {num('maxSendAttempts', 'Attempts per channel (temporary errors)')}
          {num('retryBackoffMinutes', 'Retry backoff (minutes × attempt)')}
          {AUDIENCES.map((aud) => (
            <div className="field" key={aud}>
              <label>Send to {aud} via</label>
              <div className="row">
                {CHANNELS.map((c) => (
                  <label key={c} style={{ fontWeight: 400 }}>
                    <input type="checkbox" checked={s.channels[aud].includes(c)} onChange={() => toggleChannel(aud, c)} /> {c}
                  </label>
                ))}
              </div>
            </div>
          ))}
          <div className="field">
            <label>If a channel fails, fall back to</label>
            {CHANNELS.map((c) => (
              <div className="row" style={{ marginBottom: 6 }} key={c}>
                <span style={{ width: 80 }}>{c} →</span>
                <select style={{ width: 140 }} value={s.fallback[c] ?? ''} onChange={(e) => set('fallback', { ...s.fallback, [c]: e.target.value })}>
                  <option value="">(no fallback)</option>
                  {CHANNELS.filter((x) => x !== c).map((x) => <option key={x}>{x}</option>)}
                </select>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="card">
        <h2>Engagement (Stage 6)</h2>
        <div className="grid grid-3">
          {num('dailyLogCheckHour', 'Check daily study log at (hour)')}
          {num('inactivityEscalateDays', 'Escalate to CRO after N days without a log')}
        </div>
      </div>
      <button className="primary">Save settings</button>
    </form>
  );
}

function TemplateForm({ name, initial }: { name: string; initial: { subject: string; body: string } }) {
  const { act } = useAdmin();
  const [t, setT] = useState(initial);
  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); act(() => api(`/api/admin/templates/${name}`, t)); }}>
      <h3>{name}</h3>
      <div className="field"><label>Subject (email)</label><input type="text" value={t.subject} onChange={(e) => setT({ ...t, subject: e.target.value })} /></div>
      <div className="field"><label>Body</label><textarea rows={3} value={t.body} onChange={(e) => setT({ ...t, body: e.target.value })} /></div>
      <button className="sm">Save template</button>
    </form>
  );
}
