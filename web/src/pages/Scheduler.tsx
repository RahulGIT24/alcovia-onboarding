// Scheduler: the durable job queue. Every future action is a row, so a restart loses nothing.
import { useApi } from '../lib/admin';
import { describeJob, fmt } from '../lib/format';
import { Loading, StatusBadge, StudentLink, When } from '../components/ui';

export function SchedulerPage() {
  const { data, error } = useApi('/api/admin/jobs');
  if (!data) return <Loading error={error} />;
  return (
    <>
      <div className="page-head"><div><h1>Scheduler</h1><div className="muted">The durable job queue. Every future action is a row here, so a server restart loses nothing.</div></div></div>
      <div className="card">
        <h2>Upcoming ({data.pending.length})</h2>
        {data.pending.length === 0 ? <div className="muted">Nothing scheduled.</div> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Runs at (IST)</th><th>What</th><th>Student</th></tr></thead>
            <tbody>{data.pending.map((j: any) => (
              <tr key={j.id}><td><When job={j} /></td><td>{describeJob(j)}</td><td>{j.student_id ? <StudentLink id={j.student_id}>{j.student_name}</StudentLink> : '—'}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      <div className="card">
        <h2>Recently finished</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>Ran at</th><th>What</th><th>Student</th><th>Status</th></tr></thead>
          <tbody>{data.recent.map((j: any) => (
            <tr key={j.id}><td className="small">{fmt(j.run_at)}</td><td>{describeJob(j)}</td><td>{j.student_name ?? '—'}</td><td><StatusBadge status={j.status} /></td></tr>
          ))}</tbody>
        </table></div>
      </div>
    </>
  );
}
