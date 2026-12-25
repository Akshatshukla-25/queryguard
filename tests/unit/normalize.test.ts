import { describe, expect, it } from 'vitest';
import { fingerprintRedis, fingerprintSql } from '../../src/analysis/fingerprint.js';
import { normalizeRedisCommand, normalizeSql } from '../../src/analysis/normalize.js';

describe('PostgreSQL SQL normalization & fingerprinting', () => {
  it('groups structurally equivalent queries with different positional params or literals', () => {
    const q1 = normalizeSql('SELECT * FROM "Post" WHERE "userId" = $1;');
    const q2 = normalizeSql('  select  *  from "Post"  where  "userId" = $2 ');
    const q3 = normalizeSql('SELECT * FROM "Post" WHERE "userId" = \'user_abc_123\'');
    const q4 = normalizeSql('SELECT * FROM "Post" WHERE "userId" = 999');

    expect(q1.normalizedSql).toBe('select * from "Post" where "userId" = $1');
    expect(q2.normalizedSql).toBe(q1.normalizedSql);
    expect(q3.normalizedSql).toBe(q1.normalizedSql);
    expect(q4.normalizedSql).toBe(q1.normalizedSql);

    expect(fingerprintSql('SELECT * FROM "Post" WHERE "userId" = $1').fingerprint).toBe(
      fingerprintSql('SELECT * FROM "Post" WHERE "userId" = 42').fingerprint
    );
  });

  it('preserves quoted identifiers case-sensitively and strips comments', () => {
    const res = normalizeSql(`
      /* Prisma traceparent='00-abc-01' */
      SELECT "User"."id", "User"."firstName" -- inline note
      FROM "User"
      WHERE "User"."isActive" = true AND "User"."deletedAt" IS NULL
    `);

    expect(res.normalizedSql).toBe(
      'select "User"."id", "User"."firstName" from "User" where "User"."isActive" = $1 and "User"."deletedAt" is null'
    );
    expect(res.tables).toEqual(['User']);
    expect(res.operation).toBe('select');
  });

  it('produces different fingerprints for distinct SQL structures', () => {
    const fpUserId = fingerprintSql('SELECT * FROM "Post" WHERE "userId" = $1').fingerprint;
    const fpAuthorId = fingerprintSql('SELECT * FROM "Post" WHERE "authorId" = $1').fingerprint;
    const fpNull = fingerprintSql('SELECT * FROM "Post" WHERE "deletedAt" IS NULL').fingerprint;
    const fpNotNull = fingerprintSql('SELECT * FROM "Post" WHERE "deletedAt" IS NOT NULL').fingerprint;

    expect(fpUserId).not.toBe(fpAuthorId);
    expect(fpNull).not.toBe(fpNotNull);
  });

  it('collapses IN (...) literal lists without merging subqueries or = $1', () => {
    const inTwo = fingerprintSql('SELECT * FROM "Post" WHERE "userId" IN ($1, $2)');
    const inFive = fingerprintSql('SELECT * FROM "Post" WHERE "userId" IN (1, 2, 3, 4, 5)');
    const eqOne = fingerprintSql('SELECT * FROM "Post" WHERE "userId" = $1');
    const subq = fingerprintSql(
      'SELECT * FROM "Post" WHERE "userId" IN (SELECT "id" FROM "User" WHERE "active" = true)'
    );

    expect(inTwo.normalized.normalizedSql).toBe('select * from "Post" where "userId" in ($?)');
    expect(inTwo.fingerprint).toBe(inFive.fingerprint);
    expect(inTwo.fingerprint).not.toBe(eqOne.fingerprint);
    expect(subq.normalized.normalizedSql).toContain('in (select "id" from "User"');
    expect(subq.fingerprint).not.toBe(inTwo.fingerprint);
  });

  it('handles negative numbers and CTE statements accurately', () => {
    const neg = normalizeSql('SELECT * FROM "Ledger" WHERE "amount" = -42.5 AND "col" - 10 > 0');
    expect(neg.normalizedSql).toBe('select * from "Ledger" where "amount" = $1 and "col" - $2 > $3');

    const cte = normalizeSql(
      'WITH active_users AS (SELECT "id" FROM "User" WHERE "active" = true) SELECT * FROM "Post" JOIN active_users ON "Post"."userId" = active_users."id"'
    );
    expect(cte.operation).toBe('select');
    expect(cte.tables).toContain('User');
    expect(cte.tables).toContain('Post');

    const ins = normalizeSql('INSERT INTO "Post" ("title", "userId") VALUES (\'Hello\', 1)');
    expect(ins.operation).toBe('insert');
    expect(ins.tables).toEqual(['Post']);
    expect(ins.normalizedSql).toBe('insert into "Post" ("title", "userId") values ($1, $2)');
  });
});

describe('Redis command normalization & fingerprinting', () => {
  it('groups dynamic numeric, UUID, and hash keys into stable patterns', () => {
    const r1 = fingerprintRedis('get', ['user:101:posts']);
    const r2 = fingerprintRedis('GET', ['user:99999:posts']);
    const rUuid = fingerprintRedis('GET', ['session:550e8400-e29b-41d4-a716-446655440000']);

    expect(r1.normalized.normalizedCommand).toBe('GET user:{id}:posts');
    expect(r1.fingerprint).toBe(r2.fingerprint);
    expect(rUuid.normalized.normalizedCommand).toBe('GET session:{uuid}');
  });

  it('keeps MGET batching distinct from single-key GET loops', () => {
    const single = fingerprintRedis('GET', ['user:1']);
    const mget2 = fingerprintRedis('MGET', ['user:1', 'user:2']);
    const mget4 = fingerprintRedis('MGET', ['user:1', 'user:2', 'user:3', 'user:4']);

    expect(mget2.fingerprint).toBe(mget4.fingerprint);
    expect(mget2.fingerprint).not.toBe(single.fingerprint);
  });
});
