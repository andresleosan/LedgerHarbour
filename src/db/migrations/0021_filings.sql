BEGIN;

-- A frozen output of a filing: figures, PDF, CSV and hash never change; a new build is a new version.
CREATE TABLE filing_packs (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  pack_kind text NOT NULL,
  period_key text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  previous_pack_id text,
  obligation_period_id text,
  financial_year_id text,
  status text NOT NULL DEFAULT 'draft',
  figures jsonb NOT NULL DEFAULT '{}'::jsonb,
  pdf bytea,
  csv text,
  sha256 text NOT NULL,
  rule_rows jsonb NOT NULL DEFAULT '[]'::jsonb,
  evidence_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  official_url text,
  pay_by_date date,
  pay_amount numeric(14,2),
  built_by text,
  approved_by text,
  approved_at timestamptz,
  invalidated_at timestamptz,
  invalid_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT filing_packs_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT filing_packs_kind_period_version_unique UNIQUE (business_id, pack_kind, period_key, version),
  CONSTRAINT filing_packs_previous_fk FOREIGN KEY (business_id, previous_pack_id)
    REFERENCES filing_packs (business_id, id),
  CONSTRAINT filing_packs_obligation_period_fk FOREIGN KEY (business_id, obligation_period_id)
    REFERENCES obligation_periods (business_id, id),
  CONSTRAINT filing_packs_year_fk FOREIGN KEY (business_id, financial_year_id)
    REFERENCES financial_years (business_id, id),
  CONSTRAINT filing_packs_builder_fk FOREIGN KEY (built_by, business_id)
    REFERENCES memberships (user_id, business_id),
  CONSTRAINT filing_packs_approver_fk FOREIGN KEY (approved_by, business_id)
    REFERENCES memberships (user_id, business_id),
  CONSTRAINT filing_packs_kind_check CHECK (pack_kind IN ('gst_return', 'self_employment', 'sole_trader_payments', 'company_accounts', 'corporate_return', 'employer_return', 'benefits_in_kind', 'manpower_return', 'annual_confirmation', 'distributions', 'partnership')),
  CONSTRAINT filing_packs_period_key_check CHECK (char_length(period_key) BETWEEN 1 AND 50),
  CONSTRAINT filing_packs_version_check CHECK (version >= 1),
  CONSTRAINT filing_packs_previous_self_check CHECK (previous_pack_id IS NULL OR previous_pack_id <> id),
  CONSTRAINT filing_packs_status_check CHECK (status IN ('draft', 'approved', 'invalid')),
  CONSTRAINT filing_packs_sha256_check CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT filing_packs_approval_check CHECK (((status = 'approved') = (approved_at IS NOT NULL AND approved_by IS NOT NULL)) OR status = 'invalid'),
  CONSTRAINT filing_packs_invalid_check CHECK ((status = 'invalid') = (invalidated_at IS NOT NULL))
);
CREATE INDEX filing_packs_obligation_period_idx ON filing_packs (business_id, obligation_period_id) WHERE obligation_period_id IS NOT NULL;

-- A company's distribution to a shareholder: recorded, never computed (decision D11).
CREATE TABLE distributions (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  distribution_date date NOT NULL,
  shareholder_name text NOT NULL,
  amount numeric(14,2) NOT NULL,
  voucher_document_id text,
  notes text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT distributions_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT distributions_voucher_fk FOREIGN KEY (business_id, voucher_document_id)
    REFERENCES documents (business_id, id),
  CONSTRAINT distributions_creator_fk FOREIGN KEY (created_by, business_id)
    REFERENCES memberships (user_id, business_id),
  CONSTRAINT distributions_shareholder_check CHECK (char_length(shareholder_name) BETWEEN 1 AND 200),
  CONSTRAINT distributions_amount_check CHECK (amount > 0)
);
CREATE INDEX distributions_business_date_idx ON distributions (business_id, distribution_date);

REVOKE DELETE, TRUNCATE ON filing_packs FROM PUBLIC;

COMMIT;
