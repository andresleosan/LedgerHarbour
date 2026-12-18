BEGIN;

-- Loses every reading, the confirmed ones too with the corrections they recorded, and the bank details of the
-- accounts; the statements already imported, their periods and their PDFs stay; a statement PDF is filed as "other".
UPDATE documents SET document_type = 'other' WHERE document_type = 'bank_statement';
ALTER TABLE documents DROP CONSTRAINT documents_document_type_check;
ALTER TABLE documents ADD CONSTRAINT documents_document_type_check CHECK (document_type IS NULL OR document_type IN ('loan', 'asset_purchase', 'licence', 'payroll', 'prior_accounts', 'other'));
ALTER TABLE money_accounts DROP CONSTRAINT IF EXISTS money_accounts_bank_name_check;
ALTER TABLE money_accounts DROP COLUMN IF EXISTS account_number_encrypted;
ALTER TABLE money_accounts DROP COLUMN IF EXISTS bank_name;
DROP TABLE IF EXISTS statement_readings;
DELETE FROM ledgerharbour_schema_migrations WHERE version = '0026_statement_readings';

COMMIT;
