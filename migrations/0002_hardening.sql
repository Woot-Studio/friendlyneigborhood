-- Friendly Neighborhood — Session versioning, kelurahan-scoped live events, rate limiting, and AI summary cache

ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE live_events ADD COLUMN kelurahan_id TEXT;
CREATE INDEX IF NOT EXISTS idx_live_events_kelurahan_id ON live_events (kelurahan_id, id);

CREATE TABLE IF NOT EXISTS rate_limits (
	key TEXT PRIMARY KEY,
	count INTEGER NOT NULL,
	reset_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_reset ON rate_limits (reset_at);

CREATE TABLE IF NOT EXISTS ai_summaries (
	kelurahan_id TEXT PRIMARY KEY,
	aggregate_hash TEXT NOT NULL,
	content TEXT NOT NULL,
	created_at TEXT NOT NULL
);
