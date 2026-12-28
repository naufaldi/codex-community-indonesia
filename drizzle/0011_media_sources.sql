CREATE TABLE IF NOT EXISTS media_sources (
  project TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  youtubeUrl TEXT,
  tweetUrl TEXT,
  CHECK (youtubeUrl IS NOT NULL OR tweetUrl IS NOT NULL)
) WITHOUT ROWID;
