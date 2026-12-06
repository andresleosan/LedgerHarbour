BEGIN;

DROP TABLE IF EXISTS year_end_answers;
DROP TABLE IF EXISTS asset_events;
DROP TABLE IF EXISTS assets;
DROP TABLE IF EXISTS allowance_pools;
DELETE FROM ledgerharbour_schema_migrations WHERE version = '0019_year_end';

COMMIT;
