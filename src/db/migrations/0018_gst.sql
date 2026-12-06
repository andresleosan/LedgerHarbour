BEGIN;

-- A correction to a filed GST return: carried to the current return when small, otherwise reported to Revenue Jersey.
CREATE TABLE gst_adjustments (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  original_period_from date NOT NULL,
  original_period_to date NOT NULL,
  description text NOT NULL,
  gst_effect numeric(14,2) NOT NULL,
  box integer,
  route text NOT NULL,
  carried_period_from date,
  carried_period_to date,
  disclosure jsonb NOT NULL DEFAULT '{}'::jsonb,
  reported_on date,
  journal_entry_id text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gst_adjustments_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT gst_adjustments_entry_fk FOREIGN KEY (business_id, journal_entry_id)
    REFERENCES journal_entries (business_id, id),
  CONSTRAINT gst_adjustments_creator_fk FOREIGN KEY (created_by, business_id)
    REFERENCES memberships (user_id, business_id),
  CONSTRAINT gst_adjustments_original_dates_check CHECK (original_period_to >= original_period_from),
  CONSTRAINT gst_adjustments_description_check CHECK (char_length(description) BETWEEN 1 AND 500),
  CONSTRAINT gst_adjustments_effect_check CHECK (gst_effect <> 0),
  CONSTRAINT gst_adjustments_box_check CHECK (box IS NULL OR box BETWEEN 1 AND 8),
  CONSTRAINT gst_adjustments_route_check CHECK (route IN ('current_return', 'revenue_jersey')),
  CONSTRAINT gst_adjustments_carried_dates_check CHECK (carried_period_from IS NULL OR carried_period_to IS NULL OR carried_period_to >= carried_period_from),
  CONSTRAINT gst_adjustments_carried_route_check CHECK (route <> 'current_return' OR (carried_period_from IS NOT NULL AND carried_period_to IS NOT NULL))
);
CREATE INDEX gst_adjustments_business_carried_idx ON gst_adjustments (business_id, carried_period_from);

COMMIT;
