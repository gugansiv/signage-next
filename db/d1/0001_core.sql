-- Staging schema; do not switch production until data parity is verified.
-- Timestamps must be imported as UTC ISO-8601 strings.
CREATE TABLE IF NOT EXISTS signage_records (
 pathname TEXT PRIMARY KEY CHECK(length(pathname) BETWEEN 1 AND 1024),
 body TEXT NOT NULL,
 etag TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 expires_at TEXT
);
CREATE INDEX IF NOT EXISTS signage_records_expiry ON signage_records(expires_at) WHERE expires_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS signage_usage (
 bucket TEXT NOT NULL,
 metric TEXT NOT NULL,
 total INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(bucket,metric)
);
