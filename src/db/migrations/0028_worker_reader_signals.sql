BEGIN;

-- LH-082: what every app process must see of the local reader, not only the one that heard it. Additive: 0027 stays.
-- `result` keeps the answer of a line proposal (an option id, a short reason, a rule text and where it came from; never a
-- document) from the moment the job is done until the request that waits for it reads it, or two minutes at most.
ALTER TABLE worker_jobs ADD COLUMN result jsonb;
ALTER TABLE worker_jobs ADD CONSTRAINT worker_jobs_result_check CHECK (result IS NULL OR (kind = 'line_proposal' AND status = 'done'));

-- When each reader last spoke to the app (a claim, a heartbeat, a result), so «Por revisar» and the reader's status
-- agree in every process. Only the reader's own id and a time.
CREATE TABLE worker_readers (
  worker_id text PRIMARY KEY,
  last_seen_at timestamptz NOT NULL
);

REVOKE DELETE, TRUNCATE ON worker_readers FROM PUBLIC;

COMMIT;
