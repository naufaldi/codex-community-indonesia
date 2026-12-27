CREATE TABLE IF NOT EXISTS creators (
 owner TEXT PRIMARY KEY NOT NULL,
 creatorId TEXT NOT NULL UNIQUE CHECK(length(creatorId)=32 AND creatorId NOT GLOB '*[^a-f0-9]*')
) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS projects_by_creator ON projects(owner,created DESC,id);
