BEGIN;

-- One row per capital allowance pool and financial year.
CREATE TABLE allowance_pools (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  financial_year_id text NOT NULL,
  pool_key text NOT NULL,
  label text NOT NULL,
  brought_forward numeric(14,2) NOT NULL DEFAULT 0,
  additions numeric(14,2) NOT NULL DEFAULT 0,
  disposal_proceeds numeric(14,2) NOT NULL DEFAULT 0,
  allowance_claimed numeric(14,2) NOT NULL DEFAULT 0,
  balancing_charge numeric(14,2) NOT NULL DEFAULT 0,
  carried_forward numeric(14,2) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT allowance_pools_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT allowance_pools_year_pool_unique UNIQUE (business_id, financial_year_id, pool_key),
  CONSTRAINT allowance_pools_year_fk FOREIGN KEY (business_id, financial_year_id)
    REFERENCES financial_years (business_id, id),
  CONSTRAINT allowance_pools_pool_key_check CHECK (char_length(pool_key) BETWEEN 1 AND 100),
  CONSTRAINT allowance_pools_label_check CHECK (char_length(label) BETWEEN 1 AND 100)
);

CREATE TABLE assets (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  description text NOT NULL,
  acquired_on date NOT NULL,
  cost numeric(14,2) NOT NULL,
  pool_key text NOT NULL DEFAULT 'general',
  is_car boolean NOT NULL DEFAULT false,
  private_use_percent numeric(5,2) NOT NULL DEFAULT 0,
  depreciation_rate numeric(7,4),
  source_invoice_id text,
  disposed_on date,
  disposal_proceeds numeric(14,2),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assets_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT assets_source_invoice_fk FOREIGN KEY (business_id, source_invoice_id)
    REFERENCES invoices (business_id, id),
  CONSTRAINT assets_description_check CHECK (char_length(description) BETWEEN 1 AND 200),
  CONSTRAINT assets_cost_check CHECK (cost > 0),
  CONSTRAINT assets_pool_key_check CHECK (char_length(pool_key) BETWEEN 1 AND 100),
  CONSTRAINT assets_private_use_check CHECK (private_use_percent BETWEEN 0 AND 100),
  CONSTRAINT assets_depreciation_rate_check CHECK (depreciation_rate IS NULL OR depreciation_rate >= 0),
  CONSTRAINT assets_disposal_check CHECK ((disposed_on IS NULL) = (disposal_proceeds IS NULL)),
  CONSTRAINT assets_disposal_date_check CHECK (disposed_on IS NULL OR disposed_on >= acquired_on)
);
CREATE INDEX assets_business_acquired_idx ON assets (business_id, acquired_on);

CREATE TABLE asset_events (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  asset_id text NOT NULL,
  event_type text NOT NULL,
  event_date date NOT NULL,
  amount numeric(14,2) NOT NULL DEFAULT 0,
  journal_entry_id text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT asset_events_asset_fk FOREIGN KEY (business_id, asset_id)
    REFERENCES assets (business_id, id),
  CONSTRAINT asset_events_entry_fk FOREIGN KEY (business_id, journal_entry_id)
    REFERENCES journal_entries (business_id, id),
  CONSTRAINT asset_events_type_check CHECK (event_type IN ('acquired', 'depreciation', 'disposal', 'adjustment'))
);
CREATE INDEX asset_events_asset_idx ON asset_events (business_id, asset_id, event_date);

-- The close questions of a financial year and their answers. The approved year's snapshot is a row here
-- (question_key 'year_snapshot') with its hash; reopening the year stamps invalidated_at.
CREATE TABLE year_end_answers (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  financial_year_id text NOT NULL,
  question_key text NOT NULL,
  answer jsonb,
  note text,
  sha256 text,
  answered_by text,
  answered_at timestamptz NOT NULL DEFAULT now(),
  invalidated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT year_end_answers_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT year_end_answers_year_question_unique UNIQUE (business_id, financial_year_id, question_key),
  CONSTRAINT year_end_answers_year_fk FOREIGN KEY (business_id, financial_year_id)
    REFERENCES financial_years (business_id, id),
  CONSTRAINT year_end_answers_answerer_fk FOREIGN KEY (answered_by, business_id)
    REFERENCES memberships (user_id, business_id),
  CONSTRAINT year_end_answers_question_check CHECK (char_length(question_key) BETWEEN 1 AND 100),
  CONSTRAINT year_end_answers_sha256_check CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$')
);

COMMIT;
