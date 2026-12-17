BEGIN;

-- A money account no longer needs a sheet of the accountant's workbook: a business without a workbook keeps
-- accounts with no sheet, and an account gets its sheet when a workbook arrives. The length check and the
-- partial unique index on (business_id, sheet_name) already accept NULL, and several NULLs never collide.
ALTER TABLE money_accounts ALTER COLUMN sheet_name DROP NOT NULL;

COMMIT;
