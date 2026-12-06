BEGIN;

-- memberships.role and join_requests.requested_role share the membership_role type (0001), so one change covers both.
ALTER TYPE membership_role ADD VALUE IF NOT EXISTS 'accountant';
ALTER TYPE membership_role ADD VALUE IF NOT EXISTS 'viewer';

COMMIT;
