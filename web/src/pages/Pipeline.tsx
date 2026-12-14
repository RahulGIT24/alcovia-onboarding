// Pipeline: every student, their stage, how long they've been there, and what happens next.
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { STAGES } from '../../../shared/stages';
import { useApi } from '../lib/admin';
import { describeJob, duration, fmt, since, stageLabel } from '../lib/format';
import { Empty, Flags, Loading, StageBadge } from '../components/ui';

export function PipelinePage() {
  const [params] = useSearchParams();
  const stage = params.get('stage');
  const navigate = useNavigate();
  const { data, error } = useApi(`/api/admin/pipeline${stage ? `?stage=${stage}` : ''}`);
  if (!data) return <Loading error={error} />;
  const total = Object.values(data.counts as Record<string, number>).reduce((a, b) => a + b, 0);

  return (
    <>
      <div className="page-head"><div><h1>Pipeline</h1><div className="muted">Every student, their current stage and how long they've been there.</div></div></div>

      <div className="funnel">
        <Link to="/admin" className={!stage ? 'active' : ''}><div className="n">{total}</div><div className="l">All students</div></Link>
        {STAGES.map((s) => (
          <Link key={s} to={`/admin?stage=${s}`} className={stage === s ? 'active' : ''}>
            <div className="n">{data.counts[s] ?? 0}</div><div className="l">{stageLabel(s)}</div>
          </Link>
        ))}
      </div>

      <div className="table-wrap">
        {data.students.length === 0 ? (
          <Empty>No students yet. Click <Link to="/admin/new">+ Add student</Link> to grant a trial or simulate a payment.</Empty>
        ) : (
          <table>
            <thead><tr><th>Student</th><th>Parent</th><th>Stage</th><th>Time in stage</th><th>Reminders</th><th>Next automatic action</th><th>CRO</th></tr></thead>
            <tbody>
              {data.students.map((s: any) => {
                const inStage = since(s.stage_entered_at, data.now);
                const slow = s.stage !== 'ACTIVE' && inStage > data.stuckAfterHours * 3600_000;
                const chasing = s.stage === 'PARENT_FORM_PENDING' || s.stage === 'APP_INSTALL_PENDING';
                return (
                  <tr key={s.id} className="clickable" onClick={() => navigate(`/admin/students/${s.id}`)}>
                    <td><b>{s.name}</b><div className="muted small">#{s.id} · {s.source}</div></td>
                    <td>{s.parent_name}<div className="muted small">{s.parent_phone}</div></td>
                    <td><StageBadge stage={s.stage} /><Flags s={s} /></td>
                    <td style={slow ? { color: 'var(--red)', fontWeight: 600 } : undefined}>{duration(inStage)}</td>
                    <td>{chasing ? `${s.reminders_sent} / ${data.maxReminders}` : '—'}</td>
                    <td>{s.next_job ? <>{describeJob(s.next_job)}<div className="muted small">{fmt(s.next_job.run_at)}</div></> : <span className="muted">—</span>}</td>
                    <td>{s.cro_name ?? '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
