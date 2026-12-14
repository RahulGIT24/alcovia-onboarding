// Add a student: grant a trial, or simulate a Razorpay payment. Both enter the exact same pipeline.
import { useState, FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAdmin } from '../lib/admin';
import { Btn } from '../components/ui';

type Family = { name: string; parentName: string; parentPhone: string; parentEmail: string; studentPhone: string };

// Random sample families, so the demo needs no typing.
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const digits = () => String(Math.floor(10000 + Math.random() * 89999));
function sampleFamily(withStudentPhone: boolean): Family {
  const last = pick(['Sharma', 'Iyer', 'Gupta', 'Reddy', 'Khan', 'Patel', 'Das', 'Menon']);
  const parent = pick(['Neha', 'Rohit', 'Priya', 'Sanjay', 'Kavita', 'Amit']);
  return {
    name: `${pick(['Aarav', 'Diya', 'Kabir', 'Ananya', 'Vihaan', 'Isha', 'Arjun', 'Meera'])} ${last}`,
    parentName: `${parent} ${last}`, parentPhone: `+9198${digits()}123`,
    parentEmail: `${parent.toLowerCase()}.${last.toLowerCase()}@example.com`,
    studentPhone: withStudentPhone ? `+9197${digits()}456` : '',
  };
}

export function AddStudentPage() {
  const { act } = useAdmin();
  const navigate = useNavigate();
  const [webhook, setWebhook] = useState<any>(null);
  // Created once when the page opens. If "Grant trial" is clicked twice, both requests carry the
  // same key, and the server's UNIQUE(source, external_id) makes the second one a no-op.
  const [trialKey] = useState(() => crypto.randomUUID());

  const grantTrial = async (f: Family) => {
    const r = await act(() => api('/api/admin/trial', { ...f, idempotencyKey: trialKey }));
    if (r) navigate(`/admin/students/${r.studentId}`);
  };
  const pay = async (f: Family) => setWebhook((await act(() => api('/api/admin/simulate-payment', f))) ?? null);
  const replay = async () => setWebhook((await act(() => api('/api/admin/replay-webhook', { body: webhook.body }))) ?? null);

  if (webhook) return <WebhookResult w={webhook} onReplay={replay} onAgain={() => setWebhook(null)} />;
  return (
    <>
      <div className="page-head"><div><h1>Add a student</h1><div className="muted">Both paths enter the exact same pipeline.</div></div></div>
      <div className="hint" style={{ marginBottom: 14 }}>
        Test numbers: ending <code>0000</code> = invalid number · <code>1111</code> = not on WhatsApp (falls back to SMS) ·
        <code>9999</code> = provider timeout on first try (retried) · email containing <code>bounce</code> bounces.
      </div>
      <div className="grid grid-2">
        <FamilyForm title="Grant a trial" initial={sampleFamily(true)} button="Grant trial & start onboarding" onSubmit={grantTrial}
          hint="Double-clicking is safe: the form carries a one-time key." />
        <FamilyForm title="Simulate a Razorpay payment" initial={sampleFamily(false)} button="Pay ₹49,999 (test mode)" onSubmit={pay}
          hint={<>Sends a signed <code>payment.captured</code> webhook to <code>/webhooks/razorpay</code>, just like Razorpay would.</>} />
      </div>
    </>
  );
}

function FamilyForm({ title, initial, button, hint, onSubmit }: {
  title: string; initial: Family; button: string; hint: React.ReactNode; onSubmit: (f: Family) => Promise<void>;
}) {
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const field = (k: keyof Family, label: string, type = 'text', required = true) => (
    <div className="field">
      <label>{label}{!required && <span className="muted"> (optional)</span>}</label>
      <input type={type} value={f[k]} required={required} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </div>
  );
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await onSubmit(f).finally(() => setBusy(false));
  };
  return (
    <form className="card" onSubmit={submit}>
      <h2>{title}</h2>
      {field('name', 'Student name')}
      <div className="grid grid-2" style={{ gap: 10 }}>{field('parentName', 'Parent name')}{field('parentPhone', 'Parent phone', 'tel')}</div>
      <div className="grid grid-2" style={{ gap: 10 }}>{field('parentEmail', 'Parent email', 'email')}{field('studentPhone', 'Student phone', 'tel', false)}</div>
      <button className="primary" disabled={busy}>{button}</button>
      <div className="hint">{hint}</div>
    </form>
  );
}

function WebhookResult({ w, onReplay, onAgain }: { w: any; onReplay: () => Promise<void>; onAgain: () => void }) {
  return (
    <>
      <div className="page-head"><div><h1>Webhook delivered</h1><div className="muted">This is the response our webhook endpoint returned.</div></div></div>
      <div className="card">
        <dl className="kv"><dt>HTTP status</dt><dd>{w.status}</dd><dt>Response</dt><dd><code>{JSON.stringify(w.response)}</code></dd></dl>
        <div className="row" style={{ marginTop: 16 }}>
          {w.response?.studentId && <Link className="btn primary" to={`/admin/students/${w.response.studentId}`}>Open student</Link>}
          <Btn onClick={onReplay} title="Razorpay retries webhooks. Send the identical event again.">Replay the same webhook (simulate a Razorpay retry)</Btn>
          <button onClick={onAgain}>Add another</button>
        </div>
        <div className="hint" style={{ marginTop: 10 }}>Replaying returns <code>duplicate: true</code> and nothing new is sent.</div>
        <details style={{ marginTop: 16 }}><summary>Raw payload</summary><pre className="small">{JSON.stringify(JSON.parse(w.body), null, 2)}</pre></details>
      </div>
    </>
  );
}
