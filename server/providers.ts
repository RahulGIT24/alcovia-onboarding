// Mock SMS / WhatsApp / Email provider.
// In production each channel would call Twilio / Gupshup / SES. The interface stays the same.
//
// Like real providers, it accepts an idempotency key: sending twice with the same key
// returns the first message instead of sending again. That's what protects us if we crash
// after the provider sent the message but before we recorded it.
//
// Built-in failure scenarios so you can demo retries and fallbacks:
//   phone ending 0000   -> invalid_number   (permanent, any phone channel)
//   phone ending 1111   -> not_on_whatsapp  (permanent, WhatsApp only -> falls back to SMS)
//   phone ending 9999   -> provider_timeout on the 1st attempt (temporary -> retried)
//   email containing "bounce" -> bounced    (permanent)
import { pool, one } from './db.js';
import { now } from './clock.js';
import type { Channel } from './config.js';

export interface OutgoingMessage {
  idempotencyKey: string;
  channel: Channel;
  to: string;
  subject: string;
  body: string;
  attempt: number;
}

export type SendResult =
  | { ok: true; providerMessageId: string }
  | { ok: false; temporary: boolean; error: string };

export async function providerSend(m: OutgoingMessage): Promise<SendResult> {
  const existing = await one(pool, `SELECT id FROM mock_provider_messages WHERE idempotency_key = $1`, [m.idempotencyKey]);
  if (existing) return { ok: true, providerMessageId: `mock_${existing.id}` };

  if (m.channel !== 'email' && m.to.endsWith('0000')) return { ok: false, temporary: false, error: 'invalid_number' };
  if (m.channel === 'whatsapp' && m.to.endsWith('1111')) return { ok: false, temporary: false, error: 'not_on_whatsapp' };
  if (m.channel === 'email' && m.to.includes('bounce')) return { ok: false, temporary: false, error: 'bounced' };
  if (m.to.endsWith('9999') && m.attempt === 1) return { ok: false, temporary: true, error: 'provider_timeout' };

  const row = await one(
    pool,
    `INSERT INTO mock_provider_messages (idempotency_key, channel, to_address, subject, body, created_at)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [m.idempotencyKey, m.channel, m.to, m.subject, m.body, now()],
  );
  return { ok: true, providerMessageId: `mock_${row.id}` };
}
