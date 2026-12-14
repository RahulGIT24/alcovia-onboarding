// A simulated student app (stands in for the real Android app).
// The server decides what to show: GET /api/public/app/me returns { screen: 'login' | 'question' | 'home', ... }.
// Every action returns the next screen, so this component never decides the flow itself.
import { useEffect, useState, FormEvent, ReactNode } from 'react';
import { api } from '../../lib/api';

export function StudentAppPage() {
  const [screen, setScreen] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api('/api/public/app/me').then(setScreen).catch((e) => setError(e.message));
  }, []);

  /** Send an action, show the screen the server returns (or its error). */
  const send = async (path: string, body: object) => {
    setError(null);
    try {
      setScreen(await api(`/api/public/app/${path}`, body));
    } catch (e: any) {
      setError(e.message);
    }
  };

  if (!screen) return <Phone>{error && <div className="flash err">{error}</div>}</Phone>;
  if (screen.screen === 'login') return <Login error={error} onLogin={(phone) => send('login', { phone })} />;
  const logout = () => send('logout', {});
  if (screen.screen === 'question') return <Phone onLogout={logout}><QuestionScreen s={screen} error={error} onAnswer={(answer) => send('answer', { questionId: screen.question.id, answer })} /></Phone>;
  return <Phone onLogout={logout}><Home s={screen} error={error} onLog={(minutes, note) => send('log', { minutes, note })} /></Phone>;
}

function Phone({ children, onLogout }: { children: ReactNode; onLogout?: () => void }) {
  return (
    <div className="phone">
      <div className="appbar">
        <div className="brand" style={{ margin: 0 }}>Alcovia</div>
        {onLogout && <button className="sm" onClick={onLogout}>Log out</button>}
      </div>
      {children}
    </div>
  );
}

function Login({ error, onLogin }: { error: string | null; onLogin: (phone: string) => void }) {
  const [phone, setPhone] = useState('');
  const submit = (e: FormEvent) => { e.preventDefault(); onLogin(phone); };
  return (
    <Phone>
      <h1>Log in</h1>
      <p className="muted">Use the mobile number from your welcome message.</p>
      {error && <div className="flash err">{error}</div>}
      <form onSubmit={submit}>
        <div className="field"><input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91…" required /></div>
        <div className="field"><input type="text" defaultValue="123456" placeholder="OTP" /><div className="hint">Demo: the OTP is pre-filled (mocked).</div></div>
        <button className="primary wide">Log in</button>
      </form>
    </Phone>
  );
}

function QuestionScreen({ s, error, onAnswer }: { s: any; error: string | null; onAnswer: (answer: string | string[]) => void }) {
  const q = s.question;
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => setPicked([]), [q.id]); // new question = empty selection
  const toggle = (v: string) => setPicked(q.type === 'multi' ? (picked.includes(v) ? picked.filter((x) => x !== v) : [...picked, v]) : [v]);
  const submit = (e: FormEvent) => { e.preventDefault(); onAnswer(q.type === 'multi' ? picked : picked[0] ?? ''); };

  return (
    <>
      <div className="progress"><div style={{ width: `${Math.min(95, 10 + s.answered * 10)}%` }} /></div>
      <div className="muted small">Hi {s.name.split(' ')[0]}! Let's get to know you.</div>
      {error && <div className="flash err">{error}</div>}
      <form onSubmit={submit}>
        {q.type === 'info' ? (
          <><div className="info-card">{q.text}</div><button className="primary wide">Continue</button></>
        ) : (
          <>
            <h2 style={{ fontSize: 18, margin: '12px 0 16px' }}>{q.text}</h2>
            {q.type === 'multi' && <div className="muted small" style={{ marginBottom: 8 }}>Pick all that apply</div>}
            {q.options.map((o: any) => (
              <label className="option" key={o.value}>
                <input type={q.type === 'multi' ? 'checkbox' : 'radio'} checked={picked.includes(o.value)} onChange={() => toggle(o.value)} /> {o.label}
              </label>
            ))}
            <button className="primary wide" style={{ marginTop: 8 }}>Next</button>
          </>
        )}
      </form>
    </>
  );
}

function Home({ s, error, onLog }: { s: any; error: string | null; onLog: (minutes: number, note: string) => void }) {
  const [minutes, setMinutes] = useState(60);
  const [note, setNote] = useState('');
  return (
    <>
      <h1>Hi {s.name.split(' ')[0]} 👋</h1>
      <p className="muted">You're all set up.</p>
      {error && <div className="flash err">{error}</div>}
      <div className="card">
        <h3>Today's study log</h3>
        {s.loggedToday && <div className="flash">Logged for today. Nice work!</div>}
        <form onSubmit={(e) => { e.preventDefault(); onLog(minutes, note); }}>
          <div className="field"><label>Minutes studied</label><input type="number" min={1} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} required /></div>
          <div className="field"><label>What did you study?</label><input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Algebra practice" /></div>
          <button className="primary wide">{s.loggedToday ? 'Update log' : 'Submit log'}</button>
        </form>
      </div>
      {s.logs.length > 0 && (
        <div className="card"><h3>Recent logs</h3>{s.logs.map((l: any) => <div className="small" key={l.log_date}>{l.log_date}: {l.minutes} min {l.note && `· ${l.note}`}</div>)}</div>
      )}
      <details>
        <summary>Your profile</summary>
        <div className="small" style={{ marginTop: 8 }}>{s.profile.map((p: any) => <div key={p.question} style={{ marginBottom: 10 }}><b>{p.question}</b><br />{p.answer}</div>)}</div>
      </details>
    </>
  );
}
