// Outbox: what the (mock) WhatsApp / SMS / email providers actually sent. Links are clickable.
import { useState } from 'react';
import { useApi } from '../lib/admin';
import { fmt } from '../lib/format';
import { Badge, Empty, Linkify, Loading } from '../components/ui';

export function OutboxPage() {
  const [q, setQ] = useState('');
  const { data, error } = useApi(`/api/admin/outbox?q=${encodeURIComponent(q)}`);
  return (
    <>
      <div className="page-head">
        <div><h1>Outbox</h1><div className="muted">What the (mock) SMS / WhatsApp / email providers actually sent. Links are clickable, so you can play the parent.</div></div>
        <input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by phone / email / text" style={{ width: 260 }} />
      </div>
      {!data ? <Loading error={error} /> : (
        <div className="table-wrap">
          {data.messages.length === 0 ? <Empty>Nothing sent yet.</Empty> : (
            <table>
              <thead><tr><th>Sent at</th><th>Channel</th><th>To</th><th>Message</th></tr></thead>
              <tbody>{data.messages.map((m: any) => (
                <tr key={m.id}>
                  <td className="small">{fmt(m.created_at)}</td><td><Badge>{m.channel}</Badge></td><td className="small">{m.to_address}</td>
                  <td>{m.channel === 'email' && <><b>{m.subject}</b><br /></>}<Linkify text={m.body} /></td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      )}
    </>
  );
}
