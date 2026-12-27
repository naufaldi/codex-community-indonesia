CREATE TABLE IF NOT EXISTS photos (
 project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 position INTEGER NOT NULL CHECK(position BETWEEN 0 AND 5),
 photo TEXT NOT NULL,
 PRIMARY KEY(project,position), UNIQUE(project,photo)
) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS by_photo ON photos(photo);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS media (
 project TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
 youtube TEXT, tweet TEXT
);
