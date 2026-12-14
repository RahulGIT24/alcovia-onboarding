# Alcovia: Zero-Touch Student Onboarding

TypeScript · **React (Vite)** frontend · **Express JSON API** · PostgreSQL (state, job queue and message log in one DB) · Luxon (IST).

```
server/   Express API (/api/admin, /api/public, /webhooks/razorpay) + the job worker. All business rules.
web/      React app: admin panel (/admin), parent form (/f/:token), APK link (/d/:token), simulated student app (/app).
shared/   Used by both: the question tree (types + DFS) and stage names.
```

## Run it
```bash
npm install
npm run db        # Postgres 16 in Docker on port 5434 (or set DATABASE_URL to any Postgres)
npm run dev       # API on :3000 + React on :5173 → open http://localhost:5173/admin (tables + seed data created on boot)
npm test          # quiet-hours + decision-model unit tests

# production: one port serves both the built React app and the API
npm run build && npm start   # http://localhost:3000/admin
```
Env (all optional, see `.env.example`): `DATABASE_URL`, `PORT`, `BASE_URL` (public URL of the web app, used in message links; defaults to :5173 in dev), `RAZORPAY_WEBHOOK_SECRET`, `ADMIN_PASSWORD` (basic auth on the admin API).

**Demo:** *+ Add student* → simulate a Razorpay payment (or replay it to see the duplicate ignored) → **Outbox** shows what was sent, with clickable links → fast-forward with the clock bar (*Next scheduled event* jumps from job to job; quiet-hour deferrals show as "was due 10:16 PM, held for quiet hours") → open the form link as the parent → open the app link, log in with the student's phone → answer the questions → study logs and nudges (Stage 6). Test numbers: ending `0000` invalid, `1111` not on WhatsApp (falls back to SMS), `9999` times out once (retried); emails containing `bounce` bounce.

## Assumptions
- Providers (Razorpay, WhatsApp, SMS, email) are mocked behind one `providerSend()` interface. The mock dedupes on an idempotency key, like Twilio, Gupshup and SES do.
- Quiet hours apply to every outgoing message, CRO messages included. The window is `[08:00, 20:00)` IST, so a send due at exactly 8 PM waits until 8 AM.
- The reminder interval counts from when the previous message *actually* went out, so a message held until 8 AM is never followed by another at 8 AM.
- Reminder policy (configurable): 5 reminders, 4h apart. At reminder 3 the CRO gets "call the parent". One interval after reminder 5, reminders stop and the student is marked *stalled*, owned by the CRO. If the family is unreachable on every channel, the CRO is flagged immediately.
- "Installed" = **first app login** (phone + OTP, mocked). A sideloaded APK can't report its own install, so APK-link clicks are logged as a soft signal only.
- Every message gets a fresh link (only token hashes are stored). Links expire after 7 days and all of them die once the form is submitted.
- The question tree is edited as a draft and published as a new version. Students keep the version they started on. Answers are final in v1 (no "back" button).
- Pause stops new automated messages. Messages already queued still go out. Manual resend is an explicit override.
- The simulated clock only moves forward. *Settings → Reset demo data* starts over.
