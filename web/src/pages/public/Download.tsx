// Stage 4: the APK link. Opening it records a click (a soft signal); the real "installed" signal is the first login.
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, ApiError } from '../../lib/api';
import { LinkProblem } from './LinkProblem';

export function DownloadPage() {
  const { token } = useParams();
  const [problem, setProblem] = useState<string | null>(null);
  const sent = useRef(false); // record the click once per page open

  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    api(`/api/public/download/${token}`, {}).catch((e) => setProblem(e instanceof ApiError ? e.data?.reason ?? 'invalid' : 'invalid'));
  }, [token]);

  if (problem) return <LinkProblem reason={problem} />;
  return (
    <div className="public">
      <div className="brand">Alcovia</div>
      <div className="card">
        <h1>Download the Alcovia app</h1>
        <p className="muted">In production this serves the APK file. For the demo, open the simulated app instead.</p>
        <Link className="btn primary wide" to="/app">Install & open the app (simulated)</Link>
      </div>
    </div>
  );
}
