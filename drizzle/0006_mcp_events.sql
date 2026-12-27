CREATE TABLE IF NOT EXISTS mcp_grants (
  id TEXT PRIMARY KEY, binding TEXT NOT NULL, generation TEXT NOT NULL,
  revision TEXT NOT NULL, sealed TEXT, verified INTEGER NOT NULL DEFAULT 0,
  expires INTEGER NOT NULL DEFAULT 0, reserved INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS mcp_active ON mcp_grants(binding, expires);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS mcp_outbox (
  id TEXT PRIMARY KEY, subscription TEXT NOT NULL REFERENCES mcp_grants(id) ON DELETE CASCADE,
  generation TEXT NOT NULL, project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL,
  UNIQUE(subscription,generation,project)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS mcp_due ON mcp_outbox(due);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS mcp_project ON mcp_outbox(project);
