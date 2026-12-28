-- Existing grants without a matching row remain project.published subscriptions.
CREATE TABLE IF NOT EXISTS mcp_cover_grants (
  subscription TEXT PRIMARY KEY REFERENCES mcp_grants(id) ON DELETE CASCADE
);
