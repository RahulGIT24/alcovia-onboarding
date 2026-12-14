// The message log table, used on the student page and on "Needs attention".
import { api } from '../lib/api';
import { useAdmin } from '../lib/admin';
import { fmt } from '../lib/format';
import { Badge, Btn, Empty, StatusBadge, StudentLink } from '../components/ui';

export function NotificationsTable({ rows, showStudent = false, resolvable = false }: { rows: any[]; showStudent?: boolean; resolvable?: boolean }) {
  const { act } = useAdmin();
  if (!rows.length) return <Empty>No messages.</Empty>;
  return (
    <div className="table-wrap">
      <table>
        <thead><tr>{showStudent && <th>Student</th>}<th>Created</th><th>To</th><th>Channel</th><th>Message</th><th>Status</th><th>Sent</th>{resolvable && <th />}</tr></thead>
        <tbody>
          {rows.map((n) => (
            <tr key={n.id}>
              {showStudent && <td><StudentLink id={n.student_id}>{n.student_name}</StudentLink></td>}
              <td className="small">{fmt(n.created_at)}</td>
              <td><b>{n.audience}</b><div className="muted small">{n.to_address}</div></td>
              <td>
                <Badge>{n.channel}</Badge>
                {n.fallback_of && <div className="muted small">fallback</div>}
                {n.manual && <div className="muted small">manual</div>}
              </td>
              <td className="small">{n.template}</td>
              <td>
                <StatusBadge status={n.status} />
                {n.error && <div className="small" style={{ color: 'var(--red)' }}>{n.error}</div>}
                {n.attempts > 1 && <div className="muted small">{n.attempts} attempts</div>}
                {resolvable && (
                  <div className="small">
                    {n.reached_other
                      ? <span style={{ color: 'var(--green)' }}>reached via another channel</span>
                      : <b style={{ color: 'var(--red)' }}>not reached on any channel</b>}
                  </div>
                )}
              </td>
              <td className="small">{fmt(n.sent_at)}</td>
              {resolvable && <td><Btn className="sm" onClick={() => act(() => api(`/api/admin/notifications/${n.id}/resolve`, {}))}>Mark resolved</Btn></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
