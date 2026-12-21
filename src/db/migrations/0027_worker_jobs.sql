BEGIN;

-- LH-082: the queue of the local reader (a PC with a graphics card that reads statements and invoices and proposes
-- where a line goes). A job holds identifiers, times, pages and fixed codes. `payload` holds the input of a line proposal
-- (the line's date, description and amount, the owner's note and the options to choose from) while the job is active,
-- and is emptied when it ends; invoices and statements never put their document here.
CREATE TABLE worker_jobs (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  kind text NOT NULL,
  subject_id text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  attempts integer NOT NULL DEFAULT 0,
  -- Only the input of a line proposal, and only while the job is active.
  payload jsonb,
  -- A fixed code, never the document's content.
  failure text,
  worker_id text,
  lease_until timestamptz,
  progress_page integer,
  progress_pages integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CONSTRAINT worker_jobs_kind_check CHECK (kind IN ('line_proposal', 'invoice_read', 'statement_read')),
  CONSTRAINT worker_jobs_status_check CHECK (status IN ('queued', 'claimed', 'done', 'failed')),
  CONSTRAINT worker_jobs_attempts_check CHECK (attempts BETWEEN 0 AND 3),
  CONSTRAINT worker_jobs_payload_check CHECK (payload IS NULL OR status IN ('queued', 'claimed'))
);
-- One active job per kind and subject; an ended one can be queued again.
CREATE UNIQUE INDEX worker_jobs_active_unique ON worker_jobs (kind, subject_id) WHERE status IN ('queued', 'claimed');
CREATE INDEX worker_jobs_queue_idx ON worker_jobs (status, kind, created_at);

REVOKE DELETE, TRUNCATE ON worker_jobs FROM PUBLIC;

COMMIT;
