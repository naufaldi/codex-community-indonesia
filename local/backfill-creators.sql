INSERT INTO creators(owner,creatorId)
SELECT owner, lower(hex(randomblob(16)))
FROM (SELECT DISTINCT owner FROM projects) AS published
WHERE NOT EXISTS (SELECT 1 FROM creators c WHERE c.owner=published.owner)
ON CONFLICT(owner) DO NOTHING;
