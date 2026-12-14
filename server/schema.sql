-- Everything lives in Postgres: state, scheduled jobs, message log, config.
-- One source of truth = one transaction can change the stage AND schedule the next step.
-- All timestamps are timestamptz (stored in UTC); IST is applied only when scheduling/displaying.

CREATE TABLE IF NOT EXISTS settings (
  key   text PRIMARY KEY,
  value jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS templates (
  key     text PRIMARY KEY,
  subject text NOT NULL,
  body    text NOT NULL
);

CREATE TABLE IF NOT EXISTS cros (
  id    serial PRIMARY KEY,
  name  text NOT NULL,
  phone text NOT NULL,
  email text NOT NULL
);

-- Versioned question tree: students stay on the version they started with.
CREATE TABLE IF NOT EXISTS question_trees (
  version    serial PRIMARY KEY,
  tree       jsonb NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
  id               serial PRIMARY KEY,
  name             text NOT NULL,
  student_phone    text,
  parent_name      text NOT NULL,
  parent_phone     text NOT NULL,
  parent_email     text NOT NULL,
  cro_id           int REFERENCES cros(id),
  source           text NOT NULL,              -- 'payment' | 'trial'
  -- The stage is only ever changed by pipeline.transition() (see pipeline.ts)
  stage            text NOT NULL,              -- PARENT_FORM_PENDING | APP_INSTALL_PENDING | IN_APP_ONBOARDING | ACTIVE
  stage_entered_at timestamptz NOT NULL,
  reminders_sent   int NOT NULL DEFAULT 0,     -- reminders sent in the CURRENT stage
  paused           boolean NOT NULL DEFAULT false,
  escalated        boolean NOT NULL DEFAULT false,
  stalled          boolean NOT NULL DEFAULT false, -- max reminders reached, a human owns it now
  form_data        jsonb,
  tree_version     int,
  created_at       timestamptz NOT NULL
);

-- Idempotency for Stage 1: the same payment / same admin click can only enroll once.
CREATE TABLE IF NOT EXISTS triggers (
  id          serial PRIMARY KEY,
  source      text NOT NULL,       -- 'razorpay' | 'admin_trial'
  external_id text NOT NULL,       -- razorpay payment id | idempotency key of the admin form
  student_id  int REFERENCES students(id),
  created_at  timestamptz NOT NULL,
  UNIQUE (source, external_id)
);

-- Append-only audit log / timeline per student.
CREATE TABLE IF NOT EXISTS events (
  id         serial PRIMARY KEY,
  student_id int NOT NULL REFERENCES students(id),
  type       text NOT NULL,
  data       jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL
);

-- Secure links. We store only a SHA-256 hash of the token, never the token itself.
CREATE TABLE IF NOT EXISTS tokens (
  id         serial PRIMARY KEY,
  student_id int NOT NULL REFERENCES students(id),
  purpose    text NOT NULL,        -- 'parent_form' | 'app_download'
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL
);

-- Durable job queue. A job is just a row, so a restart loses nothing.
CREATE TABLE IF NOT EXISTS jobs (
  id           serial PRIMARY KEY,
  type         text NOT NULL,      -- 'send' | 'reminder' | 'daily_check'
  student_id   int REFERENCES students(id),
  payload      jsonb NOT NULL DEFAULT '{}',
  run_at       timestamptz NOT NULL,           -- in simulated time
  status       text NOT NULL DEFAULT 'pending', -- pending | running | done | failed | cancelled
  attempts     int NOT NULL DEFAULT 0,
  locked_until timestamptz,                    -- lease in REAL time: a crashed worker's job gets picked up again
  last_error   text,
  dedupe_key   text UNIQUE,                    -- scheduling the same step twice is a no-op
  created_at   timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_due_idx ON jobs (status, run_at);

-- One row per (message, channel). Our record of every send attempt.
CREATE TABLE IF NOT EXISTS notifications (
  id             serial PRIMARY KEY,
  student_id     int NOT NULL REFERENCES students(id),
  message_key    text NOT NULL,       -- e.g. "12:PARENT_FORM_PENDING:reminder3:parent"
  idem_key       text NOT NULL UNIQUE,-- message_key + channel -> never send the same thing twice
  audience       text NOT NULL,       -- parent | student | cro
  channel        text NOT NULL,       -- whatsapp | sms | email
  to_address     text NOT NULL,
  template       text NOT NULL,
  subject        text NOT NULL,
  body           text NOT NULL,
  status         text NOT NULL DEFAULT 'queued', -- queued | sending | retrying | delivered | failed
  attempts       int NOT NULL DEFAULT 0,
  error          text,
  provider_msg_id text,
  fallback_of    int REFERENCES notifications(id),
  manual         boolean NOT NULL DEFAULT false,
  resolved_at    timestamptz,                    -- an admin acknowledged the failure
  created_at     timestamptz NOT NULL,
  sent_at        timestamptz
);

-- Pretend provider (Twilio / Gupshup / SES). This IS the "outbox": what actually went out.
-- It dedupes on idempotency key, like real providers do.
CREATE TABLE IF NOT EXISTS mock_provider_messages (
  id              serial PRIMARY KEY,
  idempotency_key text NOT NULL UNIQUE,
  channel         text NOT NULL,
  to_address      text NOT NULL,
  subject         text NOT NULL,
  body            text NOT NULL,
  created_at      timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS onboarding_answers (
  student_id  int NOT NULL REFERENCES students(id),
  question_id text NOT NULL,
  answer      jsonb NOT NULL,
  created_at  timestamptz NOT NULL,
  PRIMARY KEY (student_id, question_id)
);

-- Stage 6 example: daily study log.
CREATE TABLE IF NOT EXISTS daily_logs (
  student_id int NOT NULL REFERENCES students(id),
  log_date   date NOT NULL,          -- IST calendar date
  minutes    int NOT NULL,
  note       text,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (student_id, log_date)
);
