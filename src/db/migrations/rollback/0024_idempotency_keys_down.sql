BEGIN;

-- Dropping a column drops the unique and check constraints that name it.
ALTER TABLE pay_runs DROP COLUMN IF EXISTS client_key;
ALTER TABLE employees DROP COLUMN IF EXISTS client_key;
ALTER TABLE gst_adjustments DROP COLUMN IF EXISTS client_key;
ALTER TABLE takings DROP COLUMN IF EXISTS client_key;
ALTER TABLE sales_invoices DROP COLUMN IF EXISTS client_key;
DELETE FROM ledgerharbour_schema_migrations WHERE version = '0024_idempotency_keys';

COMMIT;
