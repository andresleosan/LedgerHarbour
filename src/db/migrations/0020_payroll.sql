BEGIN;

CREATE TABLE employees (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  full_name text NOT NULL,
  tin_encrypted text,
  social_security_number_encrypted text,
  pay_basis text NOT NULL DEFAULT 'salary',
  monthly_salary numeric(14,2),
  hourly_rate numeric(14,2),
  payment_method text NOT NULL DEFAULT 'bank_transfer',
  itis_rate numeric(7,4),
  itis_notice_date date,
  employment_type text NOT NULL DEFAULT 'employed',
  exempt_id_encrypted text,
  contract_type text NOT NULL DEFAULT 'full_time',
  weekly_hours numeric(5,2),
  registration_card text,
  housing_status text,
  uses_licensed_permission boolean NOT NULL DEFAULT false,
  is_director boolean NOT NULL DEFAULT false,
  shareholding_percent numeric(5,2) NOT NULL DEFAULT 0,
  start_date date,
  end_date date,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT employees_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT employees_name_check CHECK (char_length(full_name) BETWEEN 1 AND 200),
  CONSTRAINT employees_pay_basis_check CHECK (pay_basis IN ('salary', 'hourly')),
  CONSTRAINT employees_payment_method_check CHECK (payment_method IN ('bank_transfer', 'cash', 'cheque')),
  CONSTRAINT employees_employment_type_check CHECK (employment_type IN ('employed', 'subcontractor', 'exempt_subcontractor')),
  CONSTRAINT employees_contract_type_check CHECK (contract_type IN ('full_time', 'part_time', 'zero_hours')),
  CONSTRAINT employees_itis_rate_check CHECK (itis_rate IS NULL OR (itis_rate >= 0 AND itis_rate <= 1)),
  CONSTRAINT employees_shareholding_check CHECK (shareholding_percent BETWEEN 0 AND 100),
  CONSTRAINT employees_dates_check CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
);

CREATE TABLE pay_runs (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  period text NOT NULL,
  run_date date NOT NULL,
  source text NOT NULL DEFAULT 'calculated',
  import_checksum text,
  status text NOT NULL DEFAULT 'draft',
  gross_total numeric(14,2) NOT NULL DEFAULT 0,
  itis_total numeric(14,2) NOT NULL DEFAULT 0,
  primary_total numeric(14,2) NOT NULL DEFAULT 0,
  secondary_total numeric(14,2) NOT NULL DEFAULT 0,
  net_total numeric(14,2) NOT NULL DEFAULT 0,
  posted_at timestamptz,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pay_runs_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT pay_runs_creator_fk FOREIGN KEY (created_by, business_id)
    REFERENCES memberships (user_id, business_id),
  CONSTRAINT pay_runs_period_check CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  CONSTRAINT pay_runs_source_check CHECK (source IN ('calculated', 'imported')),
  CONSTRAINT pay_runs_status_check CHECK (status IN ('draft', 'posted', 'void'))
);
CREATE INDEX pay_runs_business_period_idx ON pay_runs (business_id, period);
CREATE UNIQUE INDEX pay_runs_business_import_checksum_unique ON pay_runs (business_id, import_checksum) WHERE import_checksum IS NOT NULL;

CREATE TABLE pay_lines (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  pay_run_id text NOT NULL,
  employee_id text NOT NULL,
  hours numeric(8,2),
  gross numeric(14,2) NOT NULL,
  itis numeric(14,2) NOT NULL DEFAULT 0,
  primary_contribution numeric(14,2) NOT NULL DEFAULT 0,
  secondary_contribution numeric(14,2) NOT NULL DEFAULT 0,
  net numeric(14,2) NOT NULL,
  itis_rate numeric(7,4),
  social_security_pay numeric(14,2) NOT NULL DEFAULT 0,
  contribution_class text NOT NULL DEFAULT 'class_1',
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pay_lines_run_employee_unique UNIQUE (pay_run_id, employee_id),
  CONSTRAINT pay_lines_run_fk FOREIGN KEY (business_id, pay_run_id)
    REFERENCES pay_runs (business_id, id),
  CONSTRAINT pay_lines_employee_fk FOREIGN KEY (business_id, employee_id)
    REFERENCES employees (business_id, id),
  CONSTRAINT pay_lines_contribution_class_check CHECK (contribution_class IN ('class_1', 'class_2')),
  CONSTRAINT pay_lines_amounts_check CHECK (gross >= 0 AND itis >= 0 AND primary_contribution >= 0 AND secondary_contribution >= 0)
);

CREATE TABLE benefits_in_kind (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  employee_id text NOT NULL,
  benefit_year integer NOT NULL,
  kind text NOT NULL,
  description text,
  amount numeric(14,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT benefits_in_kind_employee_fk FOREIGN KEY (business_id, employee_id)
    REFERENCES employees (business_id, id),
  CONSTRAINT benefits_in_kind_year_check CHECK (benefit_year BETWEEN 2000 AND 2200),
  CONSTRAINT benefits_in_kind_kind_check CHECK (char_length(kind) BETWEEN 1 AND 100),
  CONSTRAINT benefits_in_kind_amount_check CHECK (amount >= 0)
);
CREATE INDEX benefits_in_kind_business_year_idx ON benefits_in_kind (business_id, benefit_year);

COMMIT;
