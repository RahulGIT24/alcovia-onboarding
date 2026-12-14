// One student: where they are, what's scheduled next, every message sent, and manual overrides.
import { useState, FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { STAGES } from '../../../shared/stages';
import { api } from '../lib/api';
import { useAdmin, useApi } from '../lib/admin';
import { describeJob, duration, eventText, fmt, since, stageLabel } from '../lib/format';
import { Btn, Flags, Loading, StageBadge, When } from '../components/ui';
import { NotificationsTable } from './Notifications';

export function StudentPage() {
  const { id } = useParams();
  const { act } = useAdmin();
  const { data, error } = useApi(`/api/admin/students/${id}`);
  // One key per page view: a double click on "Resend" sends one message, not two.
  const [resendKey, setResendKey] = useState(() => crypto.randomUUID());
  if (!data) return <Loading error={error} />;
  const s = data.student;
  const idx = STAGES.indexOf(s.stage);
  const canResend = s.stage === 'PARENT_FORM_PENDING' || s.stage === 'APP_INSTALL_PENDING';
  const post = (action: string, body: object = {}) => act(() => api(`/api/admin/students/${s.id}/${action}`, body));

  return (
    <>
      <div className="page-head">
        <div>
          <div className="muted small"><Link to="/admin">← Pipeline</Link></div>
          <h1>{s.name} <span className="muted" style={{ fontWeight: 400 }}>#{s.id}</span></h1>
          <div><StageBadge stage={s.stage} /><Flags s={s} /> <span className="muted small">in this stage for {duration(since(s.stage_entered_at, data.now))}</span></div>
        </div>
        <div className="row">
          {s.paused || s.stalled
            ? <Btn className="primary" onClick={() => post('resume')}>{s.stalled ? 'Restart reminders' : 'Resume automation'}</Btn>
            : <Btn onClick={() => post('pause')}>Pause automation</Btn>}
          {canResend && (
            <Btn title="Manual override: sends a fresh link now (or at 8 AM if in quiet hours)"
              onClick={async () => { await post('resend', { key: resendKey }); setResendKey(crypto.randomUUID()); }}>
              Resend {s.stage === 'PARENT_FORM_PENDING' ? 'form link' : 'app link'}
            </Btn>
          )}
        </div>
      </div>

      <div className="stepper">
        {STAGES.map((st, i) => <div key={st} className={`step ${i < idx ? 'done' : i === idx ? 'current' : ''}`}>{i + 1}. {stageLabel(st)}</div>)}
      </div>

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <div className="card">
          <h2>Family</h2>
          <dl className="kv">
            <dt>Parent</dt><dd>{s.parent_name}</dd>
            <dt>Parent phone</dt><dd>{s.parent_phone}</dd>
            <dt>Parent email</dt><dd>{s.parent_email}</dd>
            <dt>Student phone</dt><dd>{s.student_phone ?? <span className="muted">not given</span>}</dd>
            <dt>CRO</dt><dd>{s.cro_name ?? '—'}</dd>
            <dt>Source</dt><dd>{s.source}</dd>
            <dt>Entered</dt><dd>{fmt(s.created_at)}</dd>
          </dl>
          <details style={{ marginTop: 12 }}>
            <summary>Fix contact details</summary>
            <ContactForm student={s} onSave={(body) => post('contact', body)} />
          </details>
        </div>

        <div className="card">
          <h2>Scheduled next</h2>
          {data.jobs.length === 0 ? <div className="muted">Nothing scheduled.</div> : (
            <table><tbody>{data.jobs.map((j: any) => <tr key={j.id}><td>{describeJob(j)}</td><td><When job={j} /></td></tr>)}</tbody></table>
          )}
          {s.form_data && (
            <>
              <h3 style={{ marginTop: 16 }}>Parent form</h3>
              <dl className="kv"><dt>School</dt><dd>{s.form_data.school}</dd><dt>City</dt><dd>{s.form_data.city}</dd></dl>
            </>
          )}
          {data.answers.length > 0 && (
            <>
              <h3 style={{ marginTop: 16 }}>Onboarding answers</h3>
              <dl className="kv">{data.answers.map((a: any, i: number) => <Pair key={i} k={a.question} v={a.answer} />)}</dl>
            </>
          )}
          {s.stage === 'ACTIVE' && (
            <>
              <h3 style={{ marginTop: 16 }}>Study logs (last 7)</h3>
              {data.logs.length
                ? <dl className="kv">{data.logs.map((l: any) => <Pair key={l.log_date} k={l.log_date} v={`${l.minutes} min${l.note ? ` · ${l.note}` : ''}`} />)}</dl>
                : <div className="muted">No logs yet.</div>}
            </>
          )}
        </div>
      </div>

      <div className="card"><h2>Notification history</h2><NotificationsTable rows={data.notifications} /></div>

      <div className="card">
        <h2>Timeline</h2>
        <ul className="timeline">
          {data.events.map((e: any) => <li key={e.id}><span className="muted small">{fmt(e.created_at)}</span> · {eventText(e)}</li>)}
        </ul>
      </div>
    </>
  );
}

const Pair = ({ k, v }: { k: string; v: string }) => <><dt>{k}</dt><dd>{v}</dd></>;

function ContactForm({ student, onSave }: { student: any; onSave: (body: object) => Promise<unknown> }) {
  const [form, setForm] = useState({ parentPhone: student.parent_phone, parentEmail: student.parent_email, studentPhone: student.student_phone ?? '' });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const submit = (e: FormEvent) => { e.preventDefault(); onSave(form); };
  return (
    <form onSubmit={submit} style={{ marginTop: 10 }}>
      <div className="field"><label>Parent phone</label><input type="tel" value={form.parentPhone} onChange={set('parentPhone')} required /></div>
      <div className="field"><label>Parent email</label><input type="email" value={form.parentEmail} onChange={set('parentEmail')} required /></div>
      <div className="field"><label>Student phone</label><input type="tel" value={form.studentPhone} onChange={set('studentPhone')} /></div>
      <button className="primary">Save</button> <span className="hint">Then use "Resend" to send the link to the new details.</span>
    </form>
  );
}
