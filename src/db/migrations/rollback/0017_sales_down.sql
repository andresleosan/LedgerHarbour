BEGIN;

DROP TABLE IF EXISTS settlements;
DROP TABLE IF EXISTS takings;
DROP TABLE IF EXISTS sales_invoice_lines;
DROP TABLE IF EXISTS sales_invoices;
DELETE FROM ledgerharbour_schema_migrations WHERE version = '0017_sales';

COMMIT;
