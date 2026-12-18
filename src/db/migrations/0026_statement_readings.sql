BEGIN;

-- LH-080: a statement PDF read by the switchable reader waits here as a proposal until the owner confirms or
-- discards it. It holds what the reader copied and the owner's corrections, never anything else; the audit and
-- the logs only say that a statement was read and how many lines it had.
CREATE TABLE statement_readings (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  document_id text NOT NULL,
  -- SHA-256 of the PDF: the same file is not read twice for one business.
  sha256 text NOT NULL,
  status text NOT NULL DEFAULT 'reading',
  attempts integer NOT NULL DEFAULT 0,
  reading jsonb,
  -- The account number or IBAN the reader copied, encrypted (identifier-crypto); the reading itself never holds it.
  account_number_encrypted text,
  corrections jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Why the last attempt gave nothing (a refusal, a cut-off answer, a failed request); never the statement's content.
  failure text,
  money_account_id text,
  statement_period_id text,
  created_by text NOT NULL,
  started_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT statement_readings_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT statement_readings_document_fk FOREIGN KEY (business_id, document_id)
    REFERENCES documents (business_id, id),
  CONSTRAINT statement_readings_account_fk FOREIGN KEY (business_id, money_account_id)
    REFERENCES money_accounts (business_id, id),
  CONSTRAINT statement_readings_period_fk FOREIGN KEY (business_id, statement_period_id)
    REFERENCES statement_periods (business_id, id),
  CONSTRAINT statement_readings_creator_fk FOREIGN KEY (created_by, business_id)
    REFERENCES memberships (user_id, business_id),
  CONSTRAINT statement_readings_status_check CHECK (status IN ('reading', 'ready', 'failed', 'confirming', 'confirmed', 'discarded')),
  CONSTRAINT statement_readings_attempts_check CHECK (attempts BETWEEN 0 AND 3),
  CONSTRAINT statement_readings_sha256_check CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT statement_readings_confirmed_check CHECK ((status = 'confirmed') = (statement_period_id IS NOT NULL))
);
CREATE INDEX statement_readings_business_created_idx ON statement_readings (business_id, created_at);
-- One live reading per file and business; a failed or discarded one can be read again.
CREATE UNIQUE INDEX statement_readings_live_file_unique ON statement_readings (business_id, sha256) WHERE status IN ('reading', 'ready', 'confirming', 'confirmed');

REVOKE DELETE, TRUNCATE ON statement_readings FROM PUBLIC;

-- The bank's name and the account number or IBAN, encrypted like tax identifiers (identifier-crypto) and shown masked.
ALTER TABLE money_accounts ADD COLUMN bank_name text;
ALTER TABLE money_accounts ADD COLUMN account_number_encrypted text;
ALTER TABLE money_accounts ADD CONSTRAINT money_accounts_bank_name_check CHECK (bank_name IS NULL OR char_length(bank_name) BETWEEN 1 AND 120);

-- The statement PDF is kept as a stored paper of its own type, never read as a purchase invoice. Only widens the list.
ALTER TABLE documents DROP CONSTRAINT documents_document_type_check;
ALTER TABLE documents ADD CONSTRAINT documents_document_type_check CHECK (document_type IS NULL OR document_type IN ('loan', 'asset_purchase', 'licence', 'payroll', 'prior_accounts', 'other', 'bank_statement'));

COMMIT;
