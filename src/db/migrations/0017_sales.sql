BEGIN;

CREATE TABLE sales_invoices (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  serial_number integer NOT NULL,
  kind text NOT NULL DEFAULT 'invoice',
  credit_for_id text,
  contact_id text,
  customer_name text NOT NULL DEFAULT '',
  issue_date date NOT NULL,
  tax_point_date date,
  due_date date,
  reference text,
  notes text,
  net_amount numeric(14,2) NOT NULL DEFAULT 0,
  gst_amount numeric(14,2) NOT NULL DEFAULT 0,
  gross_amount numeric(14,2) NOT NULL DEFAULT 0,
  paid_amount numeric(14,2) NOT NULL DEFAULT 0,
  paid_on date,
  status text NOT NULL DEFAULT 'draft',
  issued_at timestamptz,
  voided_at timestamptz,
  written_off_on date,
  bad_debt_net_amount numeric(14,2) NOT NULL DEFAULT 0,
  bad_debt_gst_amount numeric(14,2) NOT NULL DEFAULT 0,
  relief_accepted_on date,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sales_invoices_business_id_unique UNIQUE (business_id, id),
  -- Numbers run in sequence per business; a retry reuses the number it was given.
  CONSTRAINT sales_invoices_business_serial_unique UNIQUE (business_id, serial_number),
  CONSTRAINT sales_invoices_credit_for_fk FOREIGN KEY (business_id, credit_for_id)
    REFERENCES sales_invoices (business_id, id),
  CONSTRAINT sales_invoices_contact_fk FOREIGN KEY (business_id, contact_id)
    REFERENCES contacts (business_id, id),
  CONSTRAINT sales_invoices_creator_fk FOREIGN KEY (created_by, business_id)
    REFERENCES memberships (user_id, business_id),
  CONSTRAINT sales_invoices_serial_check CHECK (serial_number >= 1),
  CONSTRAINT sales_invoices_kind_check CHECK (kind IN ('invoice', 'credit_note')),
  CONSTRAINT sales_invoices_credit_for_check CHECK (credit_for_id IS NULL OR (kind = 'credit_note' AND credit_for_id <> id)),
  CONSTRAINT sales_invoices_status_check CHECK (status IN ('draft', 'issued', 'void')),
  CONSTRAINT sales_invoices_paid_amount_check CHECK (paid_amount >= 0)
);
CREATE INDEX sales_invoices_business_date_idx ON sales_invoices (business_id, issue_date);

CREATE TABLE sales_invoice_lines (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  sales_invoice_id text NOT NULL,
  line_no integer NOT NULL,
  description text NOT NULL DEFAULT '',
  quantity numeric(14,4) NOT NULL DEFAULT 1,
  net_amount numeric(14,2) NOT NULL,
  gst_amount numeric(14,2) NOT NULL DEFAULT 0,
  gst_treatment text,
  account_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sales_invoice_lines_invoice_line_unique UNIQUE (sales_invoice_id, line_no),
  CONSTRAINT sales_invoice_lines_invoice_fk FOREIGN KEY (business_id, sales_invoice_id)
    REFERENCES sales_invoices (business_id, id),
  CONSTRAINT sales_invoice_lines_account_fk FOREIGN KEY (business_id, account_key)
    REFERENCES accounts (business_id, key),
  CONSTRAINT sales_invoice_lines_line_no_check CHECK (line_no >= 1),
  CONSTRAINT sales_invoice_lines_gst_treatment_check CHECK (gst_treatment IS NULL OR gst_treatment IN ('standard', 'zero_rated', 'exempt', 'outside_scope', 'import_goods', 'reverse_charge_services', 'ise_supply', 'unregistered_supplier'))
);

CREATE TABLE takings (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  taking_date date NOT NULL,
  method text NOT NULL,
  kind text NOT NULL DEFAULT 'sales',
  gross_amount numeric(14,2) NOT NULL,
  gst_amount numeric(14,2) NOT NULL DEFAULT 0,
  gst_treatment text,
  movement_id text,
  service_charge_compulsory boolean,
  service_charge_passed_to_staff text,
  notes text,
  voided_at timestamptz,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT takings_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT takings_movement_fk FOREIGN KEY (business_id, movement_id)
    REFERENCES movements (business_id, id),
  CONSTRAINT takings_creator_fk FOREIGN KEY (created_by, business_id)
    REFERENCES memberships (user_id, business_id),
  CONSTRAINT takings_method_check CHECK (method IN ('cash', 'card', 'transfer', 'other')),
  CONSTRAINT takings_kind_check CHECK (kind IN ('sales', 'service_charge', 'tip', 'deposit')),
  CONSTRAINT takings_gst_treatment_check CHECK (gst_treatment IS NULL OR gst_treatment IN ('standard', 'zero_rated', 'exempt', 'outside_scope', 'import_goods', 'reverse_charge_services', 'ise_supply', 'unregistered_supplier')),
  CONSTRAINT takings_gst_amount_check CHECK (gst_amount >= 0),
  CONSTRAINT takings_service_charge_answers_check CHECK (
    kind <> 'service_charge'
    OR (service_charge_compulsory IS NOT NULL AND service_charge_passed_to_staff IS NOT NULL AND char_length(service_charge_passed_to_staff) > 0)
  )
);
CREATE INDEX takings_business_date_idx ON takings (business_id, taking_date);

CREATE TABLE settlements (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  settlement_date date NOT NULL,
  provider text NOT NULL,
  reference text,
  gross_amount numeric(14,2) NOT NULL,
  fees_amount numeric(14,2) NOT NULL DEFAULT 0,
  refunds_amount numeric(14,2) NOT NULL DEFAULT 0,
  payout_amount numeric(14,2) NOT NULL,
  voided_at timestamptz,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT settlements_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT settlements_creator_fk FOREIGN KEY (created_by, business_id)
    REFERENCES memberships (user_id, business_id),
  CONSTRAINT settlements_provider_check CHECK (char_length(provider) BETWEEN 1 AND 100),
  CONSTRAINT settlements_amounts_check CHECK (fees_amount >= 0 AND refunds_amount >= 0),
  CONSTRAINT settlements_payout_check CHECK (payout_amount = gross_amount - fees_amount - refunds_amount)
);
CREATE INDEX settlements_business_date_idx ON settlements (business_id, settlement_date);

COMMIT;
