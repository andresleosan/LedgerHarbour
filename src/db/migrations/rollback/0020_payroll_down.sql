BEGIN;

DROP TABLE IF EXISTS benefits_in_kind;
DROP TABLE IF EXISTS pay_lines;
DROP TABLE IF EXISTS pay_runs;
DROP TABLE IF EXISTS employees;
DELETE FROM ledgerharbour_schema_migrations WHERE version = '0020_payroll';

COMMIT;
