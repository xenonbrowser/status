-- Who may open the admin page and call /mcp. Every code, session and token is stored only as its SHA-256 hash. Codes
-- and tokens are written by scripts/admin.ts, outside the Worker.
CREATE TABLE passkeys (
  id INTEGER PRIMARY KEY,
  credential_id TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE TABLE registration_codes (
  hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE sessions (
  hash TEXT PRIMARY KEY,
  passkey_id INTEGER NOT NULL REFERENCES passkeys(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;

-- Marks the challenges the Worker gives out, so that asking for one stores nothing. It signs nobody in.
CREATE TABLE challenge_key (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  key TEXT NOT NULL
);
INSERT INTO challenge_key (id, key) VALUES (1, hex(randomblob(32)));

-- The challenges a passkey has answered, until they expire.
CREATE TABLE used_challenges (
  challenge TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;

-- `scopes` is a JSON list of the names in src/scopes.ts.
CREATE TABLE mcp_tokens (
  name TEXT PRIMARY KEY,
  hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
