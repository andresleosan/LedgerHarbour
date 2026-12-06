BEGIN;

DROP TABLE IF EXISTS gst_adjustments;
DELETE FROM ledgerharbour_schema_migrations WHERE version = '0018_gst';

COMMIT;
