CREATE TABLE IF NOT EXISTS project_slugs (
 project TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
 slug TEXT NOT NULL UNIQUE CHECK (
   length(slug) BETWEEN 1 AND 64 AND slug NOT GLOB '*[^a-z0-9-]*'
   AND slug NOT LIKE '-%' AND slug NOT LIKE '%-' AND slug NOT LIKE '%--%'
   AND slug NOT IN ('edit','new','submit','api')
 )
) WITHOUT ROWID;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS creator_slugs (
 owner TEXT PRIMARY KEY REFERENCES creators(owner) ON DELETE CASCADE,
 slug TEXT NOT NULL UNIQUE CHECK (
   length(slug) BETWEEN 1 AND 64 AND slug NOT GLOB '*[^a-z0-9-]*'
   AND slug NOT LIKE '-%' AND slug NOT LIKE '%-' AND slug NOT LIKE '%--%'
   AND slug NOT IN ('edit','new','submit','api')
   AND (length(slug)<>32 OR slug GLOB '*[^a-f0-9]*')
 )
) WITHOUT ROWID;
