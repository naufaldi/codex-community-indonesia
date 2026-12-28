-- The subscription ID binds the owner email, Sites principal, callback and event.
-- Keep receipts independent of the ephemeral outbox and revoked subscriptions.
CREATE TABLE IF NOT EXISTS mcp_cover_requests (
  id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  subscription TEXT NOT NULL, generation TEXT NOT NULL, binding TEXT NOT NULL,
  owner TEXT NOT NULL, original TEXT NOT NULL, url TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0 CHECK(revision=0),
  expires INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'pending'
    CHECK(state IN ('pending','applied','stale')),
  digest TEXT, objectKey TEXT UNIQUE, attempt TEXT, lease INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0, started INTEGER NOT NULL DEFAULT 0,
  UNIQUE(project,subscription,generation)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS mcp_cover_expiry ON mcp_cover_requests(expires);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS mcp_cover_started ON mcp_cover_requests(started);
