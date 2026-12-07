BEGIN;

DROP TABLE IF EXISTS member_invitations;
DELETE FROM ledgerharbour_schema_migrations WHERE version = '0023_member_invitations';

COMMIT;
