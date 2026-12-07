BEGIN;

-- An invitation to join a business as accountant or viewer. Only the SHA-256 of the random token is stored.
CREATE TABLE member_invitations (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id),
  email text NOT NULL,
  role text NOT NULL,
  token_hash text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  accepted_by text REFERENCES users(id),
  revoked_at timestamptz,
  CONSTRAINT member_invitations_business_id_unique UNIQUE (business_id, id),
  CONSTRAINT member_invitations_token_hash_unique UNIQUE (token_hash),
  CONSTRAINT member_invitations_creator_fk FOREIGN KEY (created_by, business_id)
    REFERENCES memberships (user_id, business_id),
  CONSTRAINT member_invitations_email_check CHECK (email = lower(email) AND char_length(email) BETWEEN 3 AND 320),
  CONSTRAINT member_invitations_role_check CHECK (role IN ('accountant', 'viewer')),
  CONSTRAINT member_invitations_token_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT member_invitations_expiry_check CHECK (expires_at > created_at),
  CONSTRAINT member_invitations_accepted_pair_check CHECK ((accepted_at IS NULL) = (accepted_by IS NULL)),
  CONSTRAINT member_invitations_closed_check CHECK (accepted_at IS NULL OR revoked_at IS NULL)
);
CREATE UNIQUE INDEX member_invitations_open_unique ON member_invitations (business_id, email) WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX member_invitations_business_created_idx ON member_invitations (business_id, created_at);

REVOKE DELETE, TRUNCATE ON member_invitations FROM PUBLIC;

COMMIT;
