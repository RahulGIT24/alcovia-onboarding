// Display helpers. All times are shown in IST, whatever the browser's timezone is.
import { DateTime } from 'luxon';
import { STAGE_LABEL, Stage } from '../../../shared/stages';

export const TZ = 'Asia/Kolkata';

/** "13 Dec, 10:00 PM" */
export function fmt(t: string | Date | null | undefined): string {
  if (!t) return '—';
  return DateTime.fromJSDate(new Date(t), { zone: TZ }).toFormat('d LLL, h:mm a');
}

/** "3h 20m", "2d 4h" */
export function duration(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60000));
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), min = m % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${min}m`;
  return `${min}m`;
}

export const since = (t: string, now: string) => new Date(now).getTime() - new Date(t).getTime();

export const stageLabel = (s: string) => STAGE_LABEL[s as Stage] ?? s;

/** One line describing a scheduled job, e.g. "Reminder #2 (Waiting for parent form)". */
export function describeJob(j: any): string {
  const p = j.payload ?? {};
  if (j.type === 'reminder') return `Reminder #${p.n} (${stageLabel(p.stage)})`;
  if (j.type === 'send') return j.n_channel ? `Send ${j.n_template} to ${j.n_audience} via ${j.n_channel}` : 'Send message';
  if (j.type === 'daily_check') return `Daily study-log check (${p.date})`;
  return j.type;
}

/** Timeline text for each event type stored in the events table. */
const EVENT_TEXT: Record<string, (d: any) => string> = {
  enrolled: (d) => `Entered the pipeline via ${d.source === 'razorpay' ? `payment ${d.externalId}` : 'admin trial'}`,
  stage_changed: (d) => `Stage: ${stageLabel(d.from)} → ${stageLabel(d.to)}`,
  reminder_sent: (d) => `Reminder #${d.n} sent`,
  escalated_to_cro: (d) => `Escalated to CRO after ${d.afterReminders} reminders`,
  stalled: (d) => `Stopped reminders after ${d.remindersSent}; handed to CRO`,
  parent_form_submitted: () => 'Parent submitted the onboarding form',
  app_link_clicked: () => 'App download link clicked',
  first_login: () => 'Student logged into the app for the first time',
  onboarding_completed: () => 'Finished in-app onboarding questions',
  automation_paused: () => 'Automation paused by admin',
  automation_resumed: () => 'Automation resumed by admin',
  automation_restarted: () => 'Automation restarted by admin (reminder count reset)',
  manual_resend: () => 'Admin manually resent the current link',
  contact_updated: (d) => `Contact details updated (parent ${d.parentPhone}, ${d.parentEmail})`,
  daily_log_missed: (d) => `No study log for ${d.daysMissed} day(s)`,
  unreachable: (d) => `Could not reach the ${d.audience} on any channel (${d.template}): flagged for the CRO`,
};
export const eventText = (e: any) => (EVENT_TEXT[e.type] ?? (() => e.type))(e.data ?? {});
