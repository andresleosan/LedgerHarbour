BEGIN;

CREATE TABLE statement_periods (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  money_account_id text NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  opening_balance numeric(14,2),
  closing_balance numeric(14,2),
  no_activity boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'open',
  reconciled_at timestamptz,
  reconciled_by text,
  document_id text,
  source_file_name text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT statement_periods_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT statement_periods_account_range_unique UNIQUE (business_id, money_account_id, period_start, period_end),
  CONSTRAINT statement_periods_account_fk FOREIGN KEY (business_id, money_account_id)
    REFERENCES money_accounts (business_id, id),
  CONSTRAINT statement_periods_document_fk FOREIGN KEY (business_id, document_id)
    REFERENCES documents (business_id, id),
  CONSTRAINT statement_periods_reconciler_fk FOREIGN KEY (reconciled_by, business_id)
    REFERENCES memberships (user_id, business_id),
  CONSTRAINT statement_periods_creator_fk FOREIGN KEY (created_by, business_id)
    REFERENCES memberships (user_id, business_id),
  CONSTRAINT statement_periods_dates_check CHECK (period_end >= period_start),
  CONSTRAINT statement_periods_status_check CHECK (status IN ('open', 'reconciled')),
  CONSTRAINT statement_periods_reconciled_check CHECK ((status = 'reconciled') = (reconciled_at IS NOT NULL))
);
CREATE INDEX statement_periods_account_idx ON statement_periods (business_id, money_account_id, period_start);

CREATE TABLE coding_rules (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  description_contains text NOT NULL,
  direction text NOT NULL DEFAULT 'any',
  money_account_id text,
  contact_id text,
  heading_id text,
  account_id text,
  gst_treatment text,
  priority integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  deactivated_at timestamptz,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coding_rules_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT coding_rules_account_fk FOREIGN KEY (business_id, money_account_id)
    REFERENCES money_accounts (business_id, id),
  CONSTRAINT coding_rules_contact_fk FOREIGN KEY (business_id, contact_id)
    REFERENCES contacts (business_id, id),
  CONSTRAINT coding_rules_heading_fk FOREIGN KEY (business_id, heading_id)
    REFERENCES account_headings (business_id, id),
  CONSTRAINT coding_rules_chart_account_fk FOREIGN KEY (business_id, account_id)
    REFERENCES accounts (business_id, id),
  CONSTRAINT coding_rules_creator_fk FOREIGN KEY (created_by, business_id)
    REFERENCES memberships (user_id, business_id),
  CONSTRAINT coding_rules_description_check CHECK (char_length(description_contains) BETWEEN 1 AND 200),
  CONSTRAINT coding_rules_direction_check CHECK (direction IN ('in', 'out', 'any')),
  CONSTRAINT coding_rules_target_check CHECK (heading_id IS NOT NULL OR account_id IS NOT NULL),
  CONSTRAINT coding_rules_gst_treatment_check CHECK (gst_treatment IS NULL OR gst_treatment IN ('standard', 'zero_rated', 'exempt', 'outside_scope', 'import_goods', 'reverse_charge_services', 'ise_supply', 'unregistered_supplier')),
  CONSTRAINT coding_rules_deactivated_check CHECK (is_active OR deactivated_at IS NOT NULL)
);
CREATE INDEX coding_rules_business_active_idx ON coding_rules (business_id, is_active, priority);

-- movements had no same-tenant key; allocations and the new movement columns need one.
ALTER TABLE movements
  ADD CONSTRAINT movements_business_id_unique UNIQUE (business_id, id);

ALTER TABLE movements
  ADD COLUMN kind text NOT NULL DEFAULT 'ordinary',
  ADD COLUMN statement_period_id text,
  ADD COLUMN coded_by_rule_id text;
ALTER TABLE movements
  ADD CONSTRAINT movements_kind_check CHECK (kind IN ('ordinary', 'owner_in', 'owner_out', 'loan_repayment')),
  ADD CONSTRAINT movements_statement_period_fk FOREIGN KEY (business_id, statement_period_id)
    REFERENCES statement_periods (business_id, id),
  ADD CONSTRAINT movements_coded_by_rule_fk FOREIGN KEY (business_id, coded_by_rule_id)
    REFERENCES coding_rules (business_id, id);
CREATE INDEX movements_statement_period_idx ON movements (business_id, statement_period_id) WHERE statement_period_id IS NOT NULL;
CREATE INDEX movements_coded_by_rule_idx ON movements (business_id, coded_by_rule_id) WHERE coded_by_rule_id IS NOT NULL;

CREATE TABLE allocations (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  movement_id text NOT NULL,
  source text NOT NULL,
  item_id text NOT NULL,
  account_key text NOT NULL,
  contact_id text,
  amount numeric(14,2) NOT NULL,
  allocation_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT allocations_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT allocations_movement_item_unique UNIQUE (business_id, movement_id, source, item_id, account_key),
  CONSTRAINT allocations_movement_fk FOREIGN KEY (business_id, movement_id)
    REFERENCES movements (business_id, id),
  CONSTRAINT allocations_source_check CHECK (char_length(source) BETWEEN 1 AND 100),
  CONSTRAINT allocations_item_id_check CHECK (char_length(item_id) BETWEEN 1 AND 200),
  CONSTRAINT allocations_amount_check CHECK (amount <> 0)
);
CREATE INDEX allocations_item_idx ON allocations (business_id, source, item_id);
CREATE INDEX allocations_movement_idx ON allocations (business_id, movement_id);

CREATE TABLE loans (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  lender text NOT NULL,
  contact_id text,
  principal numeric(14,2) NOT NULL,
  drawn_on date NOT NULL,
  interest_rate numeric(7,4),
  document_id text,
  is_active boolean NOT NULL DEFAULT true,
  closed_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT loans_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT loans_contact_fk FOREIGN KEY (business_id, contact_id)
    REFERENCES contacts (business_id, id),
  CONSTRAINT loans_document_fk FOREIGN KEY (business_id, document_id)
    REFERENCES documents (business_id, id),
  CONSTRAINT loans_lender_check CHECK (char_length(lender) BETWEEN 1 AND 200),
  CONSTRAINT loans_principal_check CHECK (principal > 0),
  CONSTRAINT loans_interest_rate_check CHECK (interest_rate IS NULL OR interest_rate >= 0),
  CONSTRAINT loans_closed_check CHECK (closed_on IS NULL OR closed_on >= drawn_on)
);

COMMIT;
