-- Structurally equivalent queries that must share a single fingerprint
SELECT * FROM "Post" WHERE "userId" = $1;
SELECT * FROM "Post" WHERE "userId" = $2;
SELECT * FROM "Post" WHERE "userId" = 42;
SELECT * FROM "Post" WHERE "userId" = 'user-abc';

-- Batch IN list variations that collapse to in ($?)
SELECT * FROM "Post" WHERE "userId" IN ($1, $2);
SELECT * FROM "Post" WHERE "userId" IN (1, 2, 3, 4);

-- Structurally distinct queries that must remain separate
SELECT * FROM "Post" WHERE "authorId" = $1;
SELECT * FROM "Post" WHERE "deletedAt" IS NULL;
SELECT * FROM "Post" WHERE "deletedAt" IS NOT NULL;
