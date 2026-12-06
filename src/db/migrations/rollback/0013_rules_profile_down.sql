BEGIN;

DROP TABLE IF EXISTS reminders_sent;
DROP TABLE IF EXISTS obligation_periods;
DROP TABLE IF EXISTS obligations;
DROP TABLE IF EXISTS profile_facts;
DROP TABLE IF EXISTS business_profiles;
DROP TABLE IF EXISTS rules;
DELETE FROM ledgerharbour_schema_migrations WHERE version = '0013_rules_profile';

COMMIT;
