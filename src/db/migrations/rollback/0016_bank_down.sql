BEGIN;

DROP TABLE IF EXISTS loans;
DROP TABLE IF EXISTS allocations;

ALTER TABLE movements
  DROP CONSTRAINT IF EXISTS movements_coded_by_rule_fk,
  DROP CONSTRAINT IF EXISTS movements_statement_period_fk,
  DROP CONSTRAINT IF EXISTS movements_kind_check,
  DROP COLUMN IF EXISTS coded_by_rule_id,
  DROP COLUMN IF EXISTS statement_period_id,
  DROP COLUMN IF EXISTS kind;

DROP TABLE IF EXISTS coding_rules;
DROP TABLE IF EXISTS statement_periods;

ALTER TABLE movements
  DROP CONSTRAINT IF EXISTS movements_business_id_unique;

DELETE FROM ledgerharbour_schema_migrations WHERE version = '0016_bank';

COMMIT;
