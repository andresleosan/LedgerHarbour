BEGIN;

CREATE TABLE accounts (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  key text NOT NULL,
  name text NOT NULL,
  type text NOT NULL,
  report_line text NOT NULL,
  self_employment_field integer,
  default_gst_treatment text NOT NULL DEFAULT 'outside_scope',
  tax_treatment text NOT NULL DEFAULT 'allowable',
  parent_key text,
  is_system boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT accounts_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT accounts_business_key_unique UNIQUE (business_id, key),
  CONSTRAINT accounts_parent_fk FOREIGN KEY (business_id, parent_key)
    REFERENCES accounts (business_id, key),
  CONSTRAINT accounts_key_check CHECK (char_length(key) BETWEEN 1 AND 100),
  CONSTRAINT accounts_name_check CHECK (char_length(name) BETWEEN 1 AND 100),
  CONSTRAINT accounts_type_check CHECK (type IN ('income', 'cost_of_sales', 'expense', 'asset', 'liability', 'equity')),
  CONSTRAINT accounts_self_employment_field_check CHECK (self_employment_field IS NULL OR self_employment_field > 0),
  CONSTRAINT accounts_default_gst_treatment_check CHECK (default_gst_treatment IN ('standard', 'zero_rated', 'exempt', 'outside_scope', 'import_goods', 'reverse_charge_services', 'ise_supply', 'unregistered_supplier')),
  CONSTRAINT accounts_tax_treatment_check CHECK (tax_treatment IN ('allowable', 'not_allowable', 'part_private', 'capital'))
);

CREATE TABLE heading_account_map (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  heading_id text NOT NULL,
  account_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT heading_account_map_heading_unique UNIQUE (business_id, heading_id),
  CONSTRAINT heading_account_map_heading_fk FOREIGN KEY (business_id, heading_id)
    REFERENCES account_headings (business_id, id),
  CONSTRAINT heading_account_map_account_fk FOREIGN KEY (business_id, account_id)
    REFERENCES accounts (business_id, id)
);

CREATE TABLE journal_entries (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  source_kind text NOT NULL,
  source_id text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  posting_key text NOT NULL,
  reverses_entry_id text,
  entry_date date NOT NULL,
  narrative text NOT NULL,
  document_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT journal_entries_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT journal_entries_posting_key_unique UNIQUE (business_id, posting_key),
  CONSTRAINT journal_entries_reverses_fk FOREIGN KEY (business_id, reverses_entry_id)
    REFERENCES journal_entries (business_id, id),
  CONSTRAINT journal_entries_document_fk FOREIGN KEY (business_id, document_id)
    REFERENCES documents (business_id, id),
  CONSTRAINT journal_entries_source_kind_check CHECK (source_kind IN ('purchase_invoice', 'movement', 'transfer', 'sales_invoice', 'sales_credit_note', 'takings', 'settlement', 'bad_debt', 'bad_debt_relief', 'input_gst_reversal', 'gst_correction', 'pay_run', 'adjustment', 'opening_position', 'accrual', 'prepayment', 'stock', 'depreciation', 'private_use')),
  CONSTRAINT journal_entries_source_id_check CHECK (char_length(source_id) BETWEEN 1 AND 200),
  CONSTRAINT journal_entries_version_check CHECK (version >= 1),
  CONSTRAINT journal_entries_posting_key_check CHECK (char_length(posting_key) BETWEEN 1 AND 500),
  CONSTRAINT journal_entries_reverses_self_check CHECK (reverses_entry_id IS NULL OR reverses_entry_id <> id),
  CONSTRAINT journal_entries_narrative_check CHECK (char_length(narrative) BETWEEN 1 AND 500)
);
-- An entry is reversed at most once, so a retried void writes nothing new.
CREATE UNIQUE INDEX journal_entries_one_reversal_unique ON journal_entries (business_id, reverses_entry_id) WHERE reverses_entry_id IS NOT NULL;
CREATE INDEX journal_entries_source_idx ON journal_entries (business_id, source_kind, source_id);
CREATE INDEX journal_entries_date_idx ON journal_entries (business_id, entry_date);

CREATE TABLE journal_lines (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  entry_id text NOT NULL,
  line_no integer NOT NULL,
  account_key text NOT NULL,
  debit numeric(14,2) NOT NULL DEFAULT 0,
  credit numeric(14,2) NOT NULL DEFAULT 0,
  contact_id text,
  gst_treatment text,
  gst_side text,
  memo text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT journal_lines_entry_line_unique UNIQUE (entry_id, line_no),
  CONSTRAINT journal_lines_entry_fk FOREIGN KEY (business_id, entry_id)
    REFERENCES journal_entries (business_id, id),
  CONSTRAINT journal_lines_account_fk FOREIGN KEY (business_id, account_key)
    REFERENCES accounts (business_id, key),
  CONSTRAINT journal_lines_line_no_check CHECK (line_no >= 1),
  -- Exactly one side carries the amount.
  CONSTRAINT journal_lines_one_side_check CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0)),
  CONSTRAINT journal_lines_gst_treatment_check CHECK (gst_treatment IS NULL OR gst_treatment IN ('standard', 'zero_rated', 'exempt', 'outside_scope', 'import_goods', 'reverse_charge_services', 'ise_supply', 'unregistered_supplier')),
  CONSTRAINT journal_lines_gst_side_check CHECK (gst_side IS NULL OR gst_side IN ('sale', 'purchase'))
);
CREATE INDEX journal_lines_account_idx ON journal_lines (business_id, account_key);
CREATE INDEX journal_lines_entry_idx ON journal_lines (business_id, entry_id);

-- A lock is never deleted: unlocking stamps unlocked_at, so the history of locks stays.
CREATE TABLE period_locks (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  from_date date NOT NULL,
  to_date date NOT NULL,
  kind text NOT NULL,
  reason text NOT NULL,
  locked_by text NOT NULL,
  locked_at timestamptz NOT NULL DEFAULT now(),
  unlocked_at timestamptz,
  unlock_reason text,
  unlocked_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT period_locks_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT period_locks_locker_fk FOREIGN KEY (locked_by, business_id)
    REFERENCES memberships (user_id, business_id),
  CONSTRAINT period_locks_unlocker_fk FOREIGN KEY (unlocked_by, business_id)
    REFERENCES memberships (user_id, business_id),
  CONSTRAINT period_locks_dates_check CHECK (to_date >= from_date),
  CONSTRAINT period_locks_kind_check CHECK (kind IN ('month', 'gst_period', 'year')),
  CONSTRAINT period_locks_reason_check CHECK (char_length(reason) BETWEEN 1 AND 500),
  CONSTRAINT period_locks_unlock_consistency_check CHECK (
    (unlocked_at IS NULL AND unlock_reason IS NULL AND unlocked_by IS NULL)
    OR (unlocked_at IS NOT NULL AND unlock_reason IS NOT NULL AND unlocked_by IS NOT NULL)
  )
);
CREATE INDEX period_locks_active_idx ON period_locks (business_id, from_date, to_date) WHERE unlocked_at IS NULL;

REVOKE DELETE, TRUNCATE ON journal_entries, journal_lines, period_locks FROM PUBLIC;

COMMIT;
