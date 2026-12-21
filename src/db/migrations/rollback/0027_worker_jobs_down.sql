BEGIN;

-- Loses the queue: jobs waiting or being read are gone, and the readings and invoices they were for stay as they are.
DROP TABLE IF EXISTS worker_jobs;
DELETE FROM ledgerharbour_schema_migrations WHERE version = '0027_worker_jobs';

COMMIT;
