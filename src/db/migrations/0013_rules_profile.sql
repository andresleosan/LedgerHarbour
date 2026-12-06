BEGIN;

-- The rule register is global: one row per rule name and start date, never edited, a change is a new row (CTL-5).
CREATE TABLE rules (
  name text NOT NULL,
  value text NOT NULL,
  valid_from date NOT NULL,
  start_verified boolean NOT NULL DEFAULT true,
  source_url text NOT NULL,
  read_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rules_pkey PRIMARY KEY (name, valid_from),
  CONSTRAINT rules_name_check CHECK (char_length(name) BETWEEN 3 AND 100),
  CONSTRAINT rules_value_check CHECK (char_length(value) BETWEEN 1 AND 200),
  CONSTRAINT rules_source_url_check CHECK (char_length(source_url) BETWEEN 1 AND 500)
);

CREATE TABLE business_profiles (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  legal_form text NOT NULL DEFAULT 'sole_trader',
  year_end_month integer NOT NULL DEFAULT 12,
  year_end_day integer NOT NULL DEFAULT 31,
  tin_encrypted text,
  gst_number_encrypted text,
  social_security_number_encrypted text,
  employer_reference_encrypted text,
  business_licence_reference_encrypted text,
  jfsc_registration_number_encrypted text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT business_profiles_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT business_profiles_business_unique UNIQUE (business_id),
  CONSTRAINT business_profiles_legal_form_check CHECK (legal_form IN ('sole_trader', 'company', 'partnership')),
  CONSTRAINT business_profiles_year_end_month_check CHECK (year_end_month BETWEEN 1 AND 12),
  CONSTRAINT business_profiles_year_end_day_check CHECK (year_end_day BETWEEN 1 AND 31)
);

-- Dated answers: the answer in force at a date is the latest row of its key with effective_from <= date.
CREATE TABLE profile_facts (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  key text NOT NULL,
  value text NOT NULL,
  effective_from date NOT NULL,
  answered_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profile_facts_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT profile_facts_key_effective_unique UNIQUE (business_id, key, effective_from),
  CONSTRAINT profile_facts_answerer_business_fk FOREIGN KEY (answered_by, business_id)
    REFERENCES memberships (user_id, business_id),
  CONSTRAINT profile_facts_key_check CHECK (char_length(key) BETWEEN 1 AND 100),
  CONSTRAINT profile_facts_value_check CHECK (char_length(value) <= 2000)
);

CREATE TABLE obligations (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  kind text NOT NULL,
  frequency text NOT NULL DEFAULT 'annual',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT obligations_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT obligations_business_kind_unique UNIQUE (business_id, kind),
  CONSTRAINT obligations_kind_check CHECK (char_length(kind) BETWEEN 1 AND 100),
  CONSTRAINT obligations_frequency_check CHECK (frequency IN ('annual', 'quarterly', 'monthly', 'one_off'))
);

CREATE TABLE obligation_periods (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  obligation_id text NOT NULL,
  period_key text NOT NULL,
  period_start date,
  period_end date,
  due_date date NOT NULL,
  status text NOT NULL DEFAULT 'not_started',
  approved_at timestamptz,
  filed_on date,
  filed_reference text,
  filed_document_id text,
  paid_on date,
  paid_reference text,
  paid_document_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT obligation_periods_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT obligation_periods_obligation_period_unique UNIQUE (obligation_id, period_key),
  CONSTRAINT obligation_periods_obligation_fk FOREIGN KEY (business_id, obligation_id)
    REFERENCES obligations (business_id, id),
  CONSTRAINT obligation_periods_filed_document_fk FOREIGN KEY (business_id, filed_document_id)
    REFERENCES documents (business_id, id),
  CONSTRAINT obligation_periods_paid_document_fk FOREIGN KEY (business_id, paid_document_id)
    REFERENCES documents (business_id, id),
  CONSTRAINT obligation_periods_period_key_check CHECK (char_length(period_key) BETWEEN 1 AND 50),
  CONSTRAINT obligation_periods_dates_check CHECK (period_start IS NULL OR period_end IS NULL OR period_end >= period_start),
  CONSTRAINT obligation_periods_status_check CHECK (status IN ('not_started', 'books_incomplete', 'ready_to_review', 'approved', 'filed', 'paid'))
);
CREATE INDEX obligation_periods_business_due_idx ON obligation_periods (business_id, due_date);

CREATE TABLE reminders_sent (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  obligation_period_id text NOT NULL,
  lead_days integer NOT NULL,
  channel text NOT NULL DEFAULT 'email',
  sent_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reminders_sent_period_lead_unique UNIQUE (obligation_period_id, lead_days),
  CONSTRAINT reminders_sent_period_fk FOREIGN KEY (business_id, obligation_period_id)
    REFERENCES obligation_periods (business_id, id),
  CONSTRAINT reminders_sent_lead_days_check CHECK (lead_days >= 0),
  CONSTRAINT reminders_sent_channel_check CHECK (channel IN ('email', 'inbox'))
);

COMMIT;
