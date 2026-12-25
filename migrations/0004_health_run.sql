-- What the service returned for its next check of itself, as JSON. One row.
CREATE TABLE health_run (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  run TEXT NOT NULL,
  at INTEGER NOT NULL
);
