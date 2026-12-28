-- Independent of grant deletion. A lost webhook response must never permit a resend.
CREATE TABLE IF NOT EXISTS mcp_cover_test (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  id TEXT NOT NULL, project TEXT NOT NULL, subscription TEXT NOT NULL,
  generation TEXT NOT NULL, binding TEXT NOT NULL, expires INTEGER NOT NULL,
  dispatched INTEGER NOT NULL, httpStatus INTEGER, finished INTEGER,
  readAt INTEGER, direction TEXT, pngSha256 TEXT, pngBytes INTEGER, rendered INTEGER
);
