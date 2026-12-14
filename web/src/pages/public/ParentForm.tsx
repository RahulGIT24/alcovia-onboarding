// Stage 2-3: the form a parent opens from WhatsApp / SMS / email. The token in the URL is the only "login".
import { useEffect, useState, FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { api, ApiError } from '../../lib/api';
import { LinkProblem } from './LinkProblem';

export function ParentFormPage() {
  const { token } = useParams();
  const [state, setState] = useState<'loading' | 'form' | 'done'>('loading');
  const [problem, setProblem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ studentName: '', studentPhone: '', school: '', city: '' });
  const [firstName, setFirstName] = useState('');

  const handle = (e: unknown) => {
    if (e instanceof ApiError && e.data?.reason) setProblem(e.data.reason); // 404 / 410: link problem
    else setError((e as Error).message);
  };

  useEffect(() => {
    api(`/api/public/form/${token}`)
      .then((d) => {
        setForm((f) => ({ ...f, studentName: d.studentName, studentPhone: d.studentPhone }));
        setFirstName(d.studentName.split(' ')[0]);
        setState('form');
      })
      .catch(handle);
  }, [token]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/api/public/form/${token}`, form);
      setState('done');
    } catch (err) {
      handle(err);
    } finally {
      setBusy(false);
    }
  };
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  if (problem) return <LinkProblem reason={problem} />;
  if (state === 'loading') return <div className="public"><div className="brand">Alcovia</div>{error && <div className="flash err">{error}</div>}</div>;
  if (state === 'done') {
    return (
      <div className="public"><div className="brand">Alcovia</div>
        <div className="card"><h1>Thank you!</h1><p>We've sent the Alcovia app download link to you and your child on WhatsApp/SMS.</p></div>
      </div>
    );
  }
  return (
    <div className="public">
      <div className="brand">Alcovia</div>
      <form className="card" onSubmit={submit}>
        <h1>Welcome to Alcovia!</h1>
        <p className="muted">A few details so we can set {firstName} up. Takes 2 minutes.</p>
        {error && <div className="flash err">{error}</div>}
        <div className="field"><label>Student's full name</label><input type="text" value={form.studentName} onChange={set('studentName')} required /></div>
        <div className="field">
          <label>Student's mobile number <span className="muted">(optional)</span></label>
          <input type="tel" value={form.studentPhone} onChange={set('studentPhone')} placeholder="+91…" />
          <div className="hint">We'll send the app link here too.</div>
        </div>
        <div className="field"><label>School</label><input type="text" value={form.school} onChange={set('school')} required /></div>
        <div className="field"><label>City</label><input type="text" value={form.city} onChange={set('city')} required /></div>
        <label style={{ fontWeight: 400, marginBottom: 16 }}><input type="checkbox" required /> I agree to Alcovia's terms and privacy policy.</label>
        <button className="primary wide" disabled={busy}>Submit</button>
      </form>
    </div>
  );
}
