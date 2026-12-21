BEGIN;

-- Loses only the readers' last signal and any proposal answer not yet read; the queue itself (0027) stays.
DROP TABLE IF EXISTS worker_readers;
ALTER TABLE worker_jobs DROP CONSTRAINT IF EXISTS worker_jobs_result_check;
ALTER TABLE worker_jobs DROP COLUMN IF EXISTS result;
DELETE FROM ledgerharbour_schema_migrations WHERE version = '0028_worker_reader_signals';

COMMIT;
