// The admin frame: top navigation, the simulated clock bar, the message banner, then the page.
import { NavLink, Link, Outlet } from 'react-router-dom';
import { DateTime } from 'luxon';
import { useAdmin, useApi } from '../lib/admin';
import { api } from '../lib/api';
import { duration, TZ } from '../lib/format';
import { Btn } from './ui';

const NAV = [
  ['/admin', 'Pipeline'],
  ['/admin/attention', 'Needs attention'],
  ['/admin/outbox', 'Outbox'],
  ['/admin/jobs', 'Scheduler'],
  ['/admin/questions', 'Question tree'],
  ['/admin/settings', 'Settings'],
] as const;

type Status = { now: string; aheadMs: number; sendingAllowed: boolean; quietStart: number; attentionCount: number };

export function Layout() {
  const { flash, act } = useAdmin();
  const { data: status } = useApi<Status>('/api/admin/status');
  const advance = (step: string) => act(() => api('/api/admin/time', { advance: step }));

  return (
    <>
      <header className="topbar">
        <div className="logo">Alcovia Ops</div>
        <nav>
          {NAV.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/admin'}>
              {label}
              {to === '/admin/attention' && !!status?.attentionCount && <span className="count">{status.attentionCount}</span>}
            </NavLink>
          ))}
        </nav>
        <Link className="btn sm primary" to="/admin/new">+ Add student</Link>
      </header>

      <div className="clockbar">
        <span className="muted">Simulated time</span>
        {status && (
          <>
            <span className="time">{DateTime.fromISO(status.now, { zone: TZ }).toFormat('ccc, d LLL yyyy · h:mm a')} IST</span>
            {status.sendingAllowed
              ? <span className="badge b-green">Sending window open</span>
              : <span className="badge b-amber">Quiet hours: messages held until {status.quietStart}:00 AM</span>}
            {status.aheadMs > 60_000 && <span className="muted small">({duration(status.aheadMs)} ahead of real time)</span>}
          </>
        )}
        <span className="spacer" />
        <span className="muted small">Fast-forward:</span>
        <Btn className="sm" onClick={() => advance('1h')}>+1 hour</Btn>
        <Btn className="sm" onClick={() => advance('4h')}>+4 hours</Btn>
        <Btn className="sm" onClick={() => advance('1d')}>+1 day</Btn>
        <Btn className="sm primary" title="Jump to the next scheduled job and run it" onClick={() => advance('next')}>Next scheduled event →</Btn>
      </div>

      <main>
        {flash && <div className={`flash ${flash.error ? 'err' : ''}`}>{flash.text}</div>}
        <Outlet />
      </main>
    </>
  );
}
