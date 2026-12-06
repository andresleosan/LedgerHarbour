BEGIN;

DROP TABLE IF EXISTS period_locks;
DROP TABLE IF EXISTS journal_lines;
DROP TABLE IF EXISTS journal_entries;
DROP TABLE IF EXISTS heading_account_map;
DROP TABLE IF EXISTS accounts;
DELETE FROM ledgerharbour_schema_migrations WHERE version = '0014_ledger';

COMMIT;
