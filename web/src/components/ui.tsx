// Small building blocks reused across pages.
import { useState, ReactNode, ButtonHTMLAttributes } from 'react';
import { Link } from 'react-router-dom';
import { stageLabel, fmt } from '../lib/format';

const STAGE_COLOR: Record<string, string> = {
  PARENT_FORM_PENDING: 'b-amber', APP_INSTALL_PENDING: 'b-blue', IN_APP_ONBOARDING: 'b-brand', ACTIVE: 'b-green',
};
const STATUS_COLOR: Record<string, string> = {
  delivered: 'b-green', failed: 'b-red', retrying: 'b-amber', sending: 'b-gray', queued: 'b-gray', done: 'b-green',
};

export const Badge = ({ color = 'b-gray', children }: { color?: string; children: ReactNode }) => <span className={`badge ${color}`}>{children}</span>;
export const StageBadge = ({ stage }: { stage: string }) => <Badge color={STAGE_COLOR[stage]}>{stageLabel(stage)}</Badge>;
export const StatusBadge = ({ status }: { status: string }) => <Badge color={STATUS_COLOR[status]}>{status}</Badge>;

/** Paused / Stalled / Escalated labels next to the stage. */
export function Flags({ s }: { s: any }) {
  return (
    <>
      {s.paused && <> <Badge>Paused</Badge></>}
      {s.stalled ? <> <Badge color="b-red">Stalled: CRO owns it</Badge></> : s.escalated && <> <Badge color="b-red">Escalated</Badge></>}
    </>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>;
export const Loading = ({ error }: { error?: string | null }) => (error ? <div className="flash err">{error}</div> : <div className="muted">Loading…</div>);

/** Text with clickable URLs (message bodies in the outbox). */
export function Linkify({ text }: { text: string }) {
  return <>{text.split(/(https?:\/\/\S+)/g).map((part, i) => (i % 2 ? <a key={i} href={part} target="_blank" rel="noreferrer">{part}</a> : part))}</>;
}

/** "8:00 AM" plus "was due 10:00 PM, held for quiet hours" when a job was pushed out of the night. */
export function When({ job }: { job: any }) {
  const deferred = job.payload?.deferredFrom;
  return (
    <>
      {fmt(job.run_at)}
      {deferred && <div className="small" style={{ color: 'var(--amber)' }}>was due {fmt(deferred)}, held for quiet hours</div>}
    </>
  );
}

/**
 * A button for async actions. Disabled while the request runs, so a double click sends one request.
 * (The server is idempotent anyway; this just keeps the UI honest.) Optional `confirm` asks first.
 */
export function Btn({ onClick, confirm, children, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> & {
  onClick: () => Promise<unknown> | void;
  confirm?: string;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      {...rest}
      disabled={busy || rest.disabled}
      onClick={async () => {
        if (confirm && !window.confirm(confirm)) return;
        setBusy(true);
        try {
          await onClick();
        } finally {
          setBusy(false);
        }
      }}
    >
      {children}
    </button>
  );
}

export const StudentLink = ({ id, children }: { id: number; children: ReactNode }) => <Link to={`/admin/students/${id}`}>{children}</Link>;
