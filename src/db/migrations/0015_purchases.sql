BEGIN;

CREATE TABLE contacts (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  name text NOT NULL,
  normalized_name text NOT NULL,
  kind text NOT NULL DEFAULT 'supplier',
  email text,
  gst_number text,
  default_heading_id text,
  default_gst_treatment text,
  default_money_account_id text,
  merged_into_id text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT contacts_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT contacts_heading_fk FOREIGN KEY (business_id, default_heading_id)
    REFERENCES account_headings (business_id, id),
  CONSTRAINT contacts_money_account_fk FOREIGN KEY (business_id, default_money_account_id)
    REFERENCES money_accounts (business_id, id),
  CONSTRAINT contacts_merged_into_fk FOREIGN KEY (business_id, merged_into_id)
    REFERENCES contacts (business_id, id),
  CONSTRAINT contacts_name_check CHECK (char_length(name) BETWEEN 1 AND 200),
  CONSTRAINT contacts_normalized_name_check CHECK (char_length(normalized_name) BETWEEN 1 AND 200),
  CONSTRAINT contacts_kind_check CHECK (kind IN ('supplier', 'customer', 'both')),
  CONSTRAINT contacts_default_gst_treatment_check CHECK (default_gst_treatment IS NULL OR default_gst_treatment IN ('standard', 'zero_rated', 'exempt', 'outside_scope', 'import_goods', 'reverse_charge_services', 'ise_supply', 'unregistered_supplier')),
  CONSTRAINT contacts_merged_self_check CHECK (merged_into_id IS NULL OR merged_into_id <> id)
);
-- A merged contact keeps its row (and its name) but stops competing for the name.
CREATE UNIQUE INDEX contacts_business_name_unique ON contacts (business_id, normalized_name) WHERE merged_into_id IS NULL;

CREATE TABLE invoice_lines (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  invoice_id text NOT NULL,
  line_no integer NOT NULL,
  description text NOT NULL DEFAULT '',
  quantity numeric(14,4) NOT NULL DEFAULT 1,
  net_amount numeric(14,2) NOT NULL,
  gst_amount numeric(14,2) NOT NULL DEFAULT 0,
  gst_treatment text,
  heading_id text,
  confidence numeric(5,4),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invoice_lines_invoice_line_unique UNIQUE (invoice_id, line_no),
  CONSTRAINT invoice_lines_invoice_fk FOREIGN KEY (business_id, invoice_id)
    REFERENCES invoices (business_id, id),
  CONSTRAINT invoice_lines_heading_fk FOREIGN KEY (business_id, heading_id)
    REFERENCES account_headings (business_id, id),
  CONSTRAINT invoice_lines_line_no_check CHECK (line_no >= 1),
  CONSTRAINT invoice_lines_gst_treatment_check CHECK (gst_treatment IS NULL OR gst_treatment IN ('standard', 'zero_rated', 'exempt', 'outside_scope', 'import_goods', 'reverse_charge_services', 'ise_supply', 'unregistered_supplier')),
  CONSTRAINT invoice_lines_confidence_check CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1))
);
CREATE INDEX invoice_lines_business_invoice_idx ON invoice_lines (business_id, invoice_id);

ALTER TABLE invoices
  ADD COLUMN contact_id text,
  ADD COLUMN supplier_gst_number text;
ALTER TABLE invoices
  ADD CONSTRAINT invoices_contact_fk FOREIGN KEY (business_id, contact_id)
    REFERENCES contacts (business_id, id);

ALTER TABLE invoice_codings
  ADD COLUMN gst_treatment text,
  ADD COLUMN gst_amount numeric(14,2),
  ADD COLUMN is_asset boolean NOT NULL DEFAULT false;
ALTER TABLE invoice_codings
  ADD CONSTRAINT invoice_codings_gst_treatment_check CHECK (gst_treatment IS NULL OR gst_treatment IN ('standard', 'zero_rated', 'exempt', 'outside_scope', 'import_goods', 'reverse_charge_services', 'ise_supply', 'unregistered_supplier')),
  ADD CONSTRAINT invoice_codings_gst_amount_check CHECK (gst_amount IS NULL OR gst_amount >= 0);

-- Other documents (EVI-5): a stored paper that is not a purchase invoice carries a type and a year and is never read.
ALTER TABLE documents
  ADD COLUMN document_type text,
  ADD COLUMN document_year integer;
ALTER TABLE documents
  ADD CONSTRAINT documents_document_type_check CHECK (document_type IS NULL OR document_type IN ('loan', 'asset_purchase', 'licence', 'payroll', 'prior_accounts', 'other')),
  ADD CONSTRAINT documents_document_year_check CHECK (document_year IS NULL OR document_year BETWEEN 1900 AND 2200);

-- A ledger line may name the supplier or customer it concerns (journal_lines is created in 0014).
ALTER TABLE journal_lines
  ADD CONSTRAINT journal_lines_contact_fk FOREIGN KEY (business_id, contact_id)
    REFERENCES contacts (business_id, id);

COMMIT;
