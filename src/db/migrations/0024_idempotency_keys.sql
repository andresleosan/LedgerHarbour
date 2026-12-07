BEGIN;

-- A client-generated key stored with a created record, so the same request sent twice returns the first record instead of
-- making a second one. NULL means the request carried no key. One request that creates several rows (takings) stores
-- "<key>/<row number>" on each row, so the pair (business_id, client_key) stays unique.
ALTER TABLE sales_invoices ADD COLUMN client_key text;
ALTER TABLE takings ADD COLUMN client_key text;
ALTER TABLE gst_adjustments ADD COLUMN client_key text;
ALTER TABLE employees ADD COLUMN client_key text;
ALTER TABLE pay_runs ADD COLUMN client_key text;

ALTER TABLE sales_invoices ADD CONSTRAINT sales_invoices_business_client_key_unique UNIQUE (business_id, client_key);
ALTER TABLE takings ADD CONSTRAINT takings_business_client_key_unique UNIQUE (business_id, client_key);
ALTER TABLE gst_adjustments ADD CONSTRAINT gst_adjustments_business_client_key_unique UNIQUE (business_id, client_key);
ALTER TABLE employees ADD CONSTRAINT employees_business_client_key_unique UNIQUE (business_id, client_key);
ALTER TABLE pay_runs ADD CONSTRAINT pay_runs_business_client_key_unique UNIQUE (business_id, client_key);

ALTER TABLE sales_invoices ADD CONSTRAINT sales_invoices_client_key_check CHECK (client_key IS NULL OR char_length(client_key) BETWEEN 1 AND 110);
ALTER TABLE takings ADD CONSTRAINT takings_client_key_check CHECK (client_key IS NULL OR char_length(client_key) BETWEEN 1 AND 110);
ALTER TABLE gst_adjustments ADD CONSTRAINT gst_adjustments_client_key_check CHECK (client_key IS NULL OR char_length(client_key) BETWEEN 1 AND 110);
ALTER TABLE employees ADD CONSTRAINT employees_client_key_check CHECK (client_key IS NULL OR char_length(client_key) BETWEEN 1 AND 110);
ALTER TABLE pay_runs ADD CONSTRAINT pay_runs_client_key_check CHECK (client_key IS NULL OR char_length(client_key) BETWEEN 1 AND 110);

COMMIT;
