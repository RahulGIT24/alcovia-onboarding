// Needs attention: everything the automation could not handle by itself.
import { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApi } from '../lib/admin';
import { describeJob, duration } from '../lib/format';
import { Badge, Empty, Loading, StageBadge, StudentLink } from '../components/ui';
import { NotificationsTable } from './Notifications';

const REASON: Record<string, (s: any) => ReactNode> = {
  stalled: (s) => <><b>Reminders stopped</b> after {s.reminders_sent}: call the family</>,
  unreachable: () => <><b>Unreachable</b> on every channel: check the contact details</>,
  daily_log_missed: () => 'Inactive: no study logs',
};

export function AttentionPage() {
  const { data, error } = useApi('/api/admin/attention');
  const navigate = useNavigate();
  const { data: clock } = useApi('/api/admin/status');
  if (!data || !clock) return <Loading error={error} />;

  const StudentRows = ({ rows, why }: { rows: any[]; why: (s: any) => ReactNode }) =>
    rows.length === 0 ? <Empty>Nothing here. 🎉</Empty> : (
      <div className="table-wrap"><table>
        <thead><tr><th>Student</th><th>Stage</th><th>Why</th><th>In stage</th><th>Parent</th></tr></thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.id} className="clickable" onClick={() => navigate(`/admin/students/${s.id}`)}>
              <td><b>{s.name}</b></td><td><StageBadge stage={s.stage} /></td><td>{why(s)}</td>
              <td>{duration(new Date(clock.now).getTime() - new Date(s.stage_entered_at).getTime())}</td>
              <td>{s.parent_name} · {s.parent_phone}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
    );

  return (
    <>
      <div className="page-head"><div><h1>Needs attention</h1><div className="muted">Everything the automation could not handle by itself. Work this list top to bottom.</div></div></div>

      <div className="card">
        <h2>Failed messages <Badge color="b-red">{data.failed.length}</Badge></h2>
        <div className="hint" style={{ marginBottom: 10 }}>Invalid numbers, bounced emails, retries used up. Fix the contact on the student page, resend, then mark resolved.</div>
        <NotificationsTable rows={data.failed} showStudent resolvable />
      </div>

      <div className="card">
        <h2>Escalated to CRO <Badge color="b-red">{data.escalated.length}</Badge></h2>
        <StudentRows rows={data.escalated} why={(s) => REASON[s.reason]?.(s) ?? `${s.reminders_sent} reminders, no response`} />
      </div>

      <div className="card">
        <h2>Stuck longer than {data.stuckAfterHours}h <Badge color="b-amber">{data.stuck.length}</Badge></h2>
        <StudentRows rows={data.stuck} why={() => 'No progress in this stage'} />
      </div>

      {data.failedJobs.length > 0 && (
        <div className="card">
          <h2>System errors <Badge color="b-red">{data.failedJobs.length}</Badge></h2>
          <div className="table-wrap"><table>
            <thead><tr><th>Job</th><th>Student</th><th>Error</th></tr></thead>
            <tbody>{data.failedJobs.map((j: any) => (
              <tr key={j.id}><td>{describeJob(j)}</td><td>{j.student_id ? <StudentLink id={j.student_id}>#{j.student_id}</StudentLink> : '—'}</td><td>{j.last_error}</td></tr>
            ))}</tbody>
          </table></div>
        </div>
      )}

      <div className="card">
        <h2>Paused <Badge>{data.paused.length}</Badge></h2>
        <StudentRows rows={data.paused} why={() => 'Automation paused by an admin'} />
      </div>
    </>
  );
}
