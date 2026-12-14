// Secure links.
// - 32 random bytes -> unguessable.
// - We store only SHA-256(token): a DB leak doesn't give working links.
// - Each link expires, belongs to exactly one student, and all of a student's form links
//   are invalidated once the form is submitted.
import { randomBytes, createHash } from 'node:crypto';
import { Db, one } from './db.js';
import { now } from './clock.js';

export type TokenPurpose = 'parent_form' | 'app_download';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export async function createToken(db: Db, studentId: number, purpose: TokenPurpose, expiryDays: number) {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(now().getTime() + expiryDays * 24 * 3600_000);
  await db.query(
    `INSERT INTO tokens (student_id, purpose, token_hash, expires_at, created_at) VALUES ($1, $2, $3, $4, $5)`,
    [studentId, purpose, hash(token), expires, now()],
  );
  return token;
}

export type TokenCheck =
  | { ok: true; studentId: number; tokenId: number }
  | { ok: false; reason: 'invalid' | 'expired' | 'used' };

/** Pass `forUpdate` inside a transaction to lock the token row while we use it. */
export async function checkToken(db: Db, token: string, purpose: TokenPurpose, forUpdate = false): Promise<TokenCheck> {
  const t = await one(
    db,
    `SELECT * FROM tokens WHERE token_hash = $1 AND purpose = $2 ${forUpdate ? 'FOR UPDATE' : ''}`,
    [hash(token), purpose],
  );
  if (!t) return { ok: false, reason: 'invalid' };
  if (t.used_at) return { ok: false, reason: 'used' };
  if (new Date(t.expires_at) < now()) return { ok: false, reason: 'expired' };
  return { ok: true, studentId: t.student_id, tokenId: t.id };
}

/** Where the React app lives. Links in messages point there (the React app then calls the API). */
export function webUrl() {
  if (process.env.BASE_URL) return process.env.BASE_URL;
  // Dev: Vite serves the React app on 5173. Production: Express serves the built app itself.
  return process.env.NODE_ENV === 'production' ? `http://localhost:${process.env.PORT ?? 3000}` : 'http://localhost:5173';
}

export function linkFor(purpose: TokenPurpose, token: string) {
  const base = webUrl();
  return `${base}${purpose === 'parent_form' ? '/f/' : '/d/'}${token}`;
}
