// Admin-editable configuration. Stored in the `settings` table, merged over these defaults.
// Nothing about timing, channels or escalation is hard-coded anywhere else.
import { Db, one, pool, many } from './db.js';
import type { QuietHours } from './quietHours.js';

export type Channel = 'whatsapp' | 'sms' | 'email';
export type Audience = 'parent' | 'student' | 'cro';

export interface Settings {
  reminderIntervalHours: number;
  maxReminders: number;      // after this many reminders we stop and hand over to the CRO
  escalateAfter: number;     // at this reminder the CRO gets an "ACTION NEEDED: call the parent"
  quietStart: number;        // 8  -> sending allowed from 08:00
  quietEnd: number;          // 20 -> no sending from 20:00
  timezone: string;
  linkExpiryDays: number;
  maxSendAttempts: number;   // retries per channel for temporary failures
  retryBackoffMinutes: number;
  stuckAfterHours: number;   // "needs attention" if a student sits in a stage longer than this
  channels: Record<Audience, Channel[]>;        // channels we send on (all of them)
  fallback: Partial<Record<Channel, Channel>>;  // if a channel fails, try this one next
  dailyLogCheckHour: number;       // Stage 6: when we check today's study log (IST)
  inactivityEscalateDays: number;  // Stage 6: missed days before escalating to the CRO
}

export const DEFAULT_SETTINGS: Settings = {
  reminderIntervalHours: 4,
  maxReminders: 5,
  escalateAfter: 3,
  quietStart: 8,
  quietEnd: 20,
  timezone: 'Asia/Kolkata',
  linkExpiryDays: 7,
  maxSendAttempts: 3,
  retryBackoffMinutes: 5,
  stuckAfterHours: 24,
  channels: { parent: ['whatsapp', 'email'], student: ['whatsapp'], cro: ['email'] },
  fallback: { whatsapp: 'sms', sms: 'email', email: 'sms' },
  dailyLogCheckHour: 19,
  inactivityEscalateDays: 3,
};

export async function getSettings(db: Db = pool): Promise<Settings> {
  const row = await one(db, `SELECT value FROM settings WHERE key = 'config'`);
  return { ...DEFAULT_SETTINGS, ...(row?.value ?? {}) };
}

export async function saveSettings(s: Settings) {
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('config', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(s)],
  );
}

export function quietHoursOf(s: Settings): QuietHours {
  return { start: s.quietStart, end: s.quietEnd, timezone: s.timezone };
}

// ---------- Message templates (editable in admin) ----------

export const DEFAULT_TEMPLATES: Record<string, { subject: string; body: string }> = {
  parent_form_link: {
    subject: 'Welcome to Alcovia: complete {{studentName}}\'s onboarding',
    body: 'Hi {{parentName}}, welcome to Alcovia! Please fill {{studentName}}\'s onboarding form (2 minutes): {{link}}',
  },
  parent_form_reminder: {
    subject: 'Reminder: {{studentName}}\'s onboarding form',
    body: 'Hi {{parentName}}, a gentle reminder ({{n}}/{{max}}) to complete {{studentName}}\'s onboarding form: {{link}}',
  },
  app_link: {
    subject: 'Download the Alcovia app',
    body: 'Form received, thank you! Download the Alcovia app here: {{link}} . {{studentName}} logs in with phone {{loginPhone}}.',
  },
  app_reminder: {
    subject: 'Reminder: install the Alcovia app',
    body: 'Reminder ({{n}}/{{max}}): {{studentName}} has not logged into the Alcovia app yet. Download: {{link}}',
  },
  cro_new_student: {
    subject: 'New student in onboarding: {{studentName}}',
    body: '{{studentName}} entered onboarding via {{source}}. Parent: {{parentName}}, {{parentPhone}}. Form link sent.',
  },
  cro_reminder: {
    subject: '{{studentName}}: reminder {{n}} sent',
    body: 'FYI: {{studentName}} is still at "{{stageLabel}}". Reminder {{n}}/{{max}} sent to the family.',
  },
  cro_escalation: {
    subject: 'ACTION NEEDED: call {{parentName}}',
    body: '{{studentName}} has been at "{{stageLabel}}" for {{hours}}h despite {{n}} reminders. Please call {{parentName}} on {{parentPhone}}.',
  },
  cro_stalled: {
    subject: 'Automation stopped for {{studentName}}',
    body: 'We sent {{n}} reminders and stopped to avoid spamming. {{studentName}} is still at "{{stageLabel}}". You own this one now: {{parentName}}, {{parentPhone}}.',
  },
  nudge_student_log: {
    subject: 'Log today\'s study',
    body: 'Hey {{studentName}}! You haven\'t logged today\'s study yet. It takes 30 seconds in the Alcovia app.',
  },
  nudge_parent_log: {
    subject: '{{studentName}} missed study logs',
    body: 'Hi {{parentName}}, {{studentName}} hasn\'t logged study for {{days}} days. A gentle nudge from you helps!',
  },
  cro_inactivity: {
    subject: 'Inactive: {{studentName}} ({{days}} days)',
    body: '{{studentName}} has not logged study for {{days}} days (last log: {{lastLog}}). Profile: {{profile}}. Parent: {{parentName}}, {{parentPhone}}.',
  },
};

export async function getTemplates(db: Db = pool) {
  const rows = await many(db, `SELECT key, subject, body FROM templates`);
  const result = { ...DEFAULT_TEMPLATES };
  for (const r of rows) result[r.key] = { subject: r.subject, body: r.body };
  return result;
}

export async function saveTemplate(key: string, subject: string, body: string) {
  await pool.query(
    `INSERT INTO templates (key, subject, body) VALUES ($1, $2, $3)
     ON CONFLICT (key) DO UPDATE SET subject = EXCLUDED.subject, body = EXCLUDED.body`,
    [key, subject, body],
  );
}

/** "Hi {{parentName}}" + {parentName: 'Asha'} -> "Hi Asha" */
export function render(text: string, vars: Record<string, unknown>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] === undefined ? '' : String(vars[k])));
}
