BEGIN;

-- Fails, and changes nothing, while an account has no sheet: give it a sheet or remove it first.
ALTER TABLE money_accounts ALTER COLUMN sheet_name SET NOT NULL;
DELETE FROM ledgerharbour_schema_migrations WHERE version = '0025_money_account_sheet_optional';

COMMIT;
