-- One status page with the services named in src/services.ts. The first schema was never deployed, so nothing moves.
DROP TABLE notice_updates;
DROP TABLE notices;
DROP TABLE status_page_monitors;
DROP TABLE status_pages;
DROP TABLE incidents;
DROP TABLE uptime_bucket_rollups;
DROP TABLE checks;
DROP TABLE monitors;
DROP TABLE worker_health;

-- The last result of each service. `detail` can hold a raw error, so only the admin page reads it.
CREATE TABLE services (
  id TEXT PRIMARY KEY,
  tracked_since INTEGER NOT NULL,
  status TEXT,
  checked_at INTEGER,
  detail TEXT
);

-- One row per service and UTC day, counting the checks by result. Checks during maintenance count only as maintenance.
CREATE TABLE uptime_days (
  service_id TEXT NOT NULL,
  day INTEGER NOT NULL,
  operational INTEGER NOT NULL DEFAULT 0,
  degraded INTEGER NOT NULL DEFAULT 0,
  outage INTEGER NOT NULL DEFAULT 0,
  maintenance INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (service_id, day)
) WITHOUT ROWID;

-- What the checks found by themselves, one row per stretch at one status. `service_id` is 'checks' when the checks
-- themselves stopped. `alert` follows the Cowtail item: new, sending (a request may have arrived), open, closed.
CREATE TABLE outages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  detail TEXT,
  item_id TEXT,
  alert TEXT NOT NULL DEFAULT 'new'
);
CREATE UNIQUE INDEX outages_open ON outages(service_id) WHERE ended_at IS NULL;
CREATE INDEX outages_unsettled ON outages(id) WHERE alert <> 'closed';
CREATE INDEX outages_ended ON outages(ended_at);

-- What the owner posts.
CREATE TABLE incidents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  impact TEXT NOT NULL,
  components TEXT NOT NULL,
  resolved_at INTEGER
);
CREATE INDEX incidents_resolved ON incidents(resolved_at);

CREATE TABLE incident_updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  state TEXT NOT NULL,
  message TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX incident_updates_incident ON incident_updates(incident_id);
