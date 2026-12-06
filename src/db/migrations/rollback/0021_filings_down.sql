BEGIN;

DROP TABLE IF EXISTS distributions;
DROP TABLE IF EXISTS filing_packs;
DELETE FROM ledgerharbour_schema_migrations WHERE version = '0021_filings';

COMMIT;
