BEGIN;

ALTER TABLE journal_lines
  DROP CONSTRAINT IF EXISTS journal_lines_contact_fk;

ALTER TABLE documents
  DROP CONSTRAINT IF EXISTS documents_document_year_check,
  DROP CONSTRAINT IF EXISTS documents_document_type_check,
  DROP COLUMN IF EXISTS document_year,
  DROP COLUMN IF EXISTS document_type;

ALTER TABLE invoice_codings
  DROP CONSTRAINT IF EXISTS invoice_codings_gst_amount_check,
  DROP CONSTRAINT IF EXISTS invoice_codings_gst_treatment_check,
  DROP COLUMN IF EXISTS is_asset,
  DROP COLUMN IF EXISTS gst_amount,
  DROP COLUMN IF EXISTS gst_treatment;

ALTER TABLE invoices
  DROP CONSTRAINT IF EXISTS invoices_contact_fk,
  DROP COLUMN IF EXISTS supplier_gst_number,
  DROP COLUMN IF EXISTS contact_id;

DROP TABLE IF EXISTS invoice_lines;
DROP TABLE IF EXISTS contacts;
DELETE FROM ledgerharbour_schema_migrations WHERE version = '0015_purchases';

COMMIT;
