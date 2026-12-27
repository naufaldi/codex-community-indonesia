CREATE TABLE IF NOT EXISTS projects (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL, requestKey TEXT NOT NULL, payload TEXT NOT NULL,
 maker TEXT NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL, cover TEXT NOT NULL,
 built TEXT NOT NULL, codex TEXT NOT NULL, tools TEXT NOT NULL, challenge TEXT NOT NULL, url TEXT NOT NULL,
 created INTEGER NOT NULL, featured INTEGER, UNIQUE(owner,requestKey)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS latest ON projects(created DESC,id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS picks ON projects(featured DESC,id) WHERE featured IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS by_cover ON projects(cover);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS votes (
 project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, voter TEXT NOT NULL, PRIMARY KEY(project,voter)
) WITHOUT ROWID;
