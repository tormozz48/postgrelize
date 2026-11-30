import { Client } from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DataTypes,
  Op,
  Sequelize,
  cast,
  col,
  filter,
  fn,
  groupingSets,
  hashtext,
  hashtextextended,
  mode,
  operation,
  percentileCont,
  percentileDisc,
  vectorDistance,
  where,
  type Transaction,
} from '../../src/index.ts';
import { testDatabaseUrl } from '../support/db-url.ts';
import { registerFileDatabase } from '../support/file-database-hooks.ts';
import { withSchema } from '../support/with-schema.ts';

// pg_trgm and vector are database-wide; this file gets its own database and installs them in public.
registerFileDatabase();

const available = async (extension: string): Promise<boolean> => {
  const client = new Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    const { rowCount } = await client.query(
      'SELECT 1 FROM pg_available_extensions WHERE name = $1',
      [extension],
    );
    return (rowCount ?? 0) > 0;
  } finally {
    await client.end();
  }
};

const hasVector = await available('vector');

const opened: Sequelize[] = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((sequelize) => sequelize.close()));
});

type Logged = Readonly<{ sql: string; bind: readonly unknown[] }>;

const connect = (schema: string, statements: Logged[] = []): Sequelize => {
  const sequelize = new Sequelize(testDatabaseUrl(), {
    // the statement as sent, with its placeholders and bound values
    logging: (_sql, options) => {
      const { parameterizedSql, bind } = (options ?? {}) as {
        parameterizedSql?: string;
        bind?: readonly unknown[];
      };
      statements.push({ sql: parameterizedSql ?? '', bind: bind ?? [] });
    },
    dialectOptions: { options: `-c search_path=${schema},public` },
  });
  opened.push(sequelize);
  return sequelize;
};

/** Plan of a statement with sequential scans off, so that a usable index is always chosen. */
const plan = async (sequelize: Sequelize, { sql, bind }: Logged): Promise<string> =>
  sequelize.transaction(async (transaction) => {
    await sequelize.query('SET LOCAL enable_seqscan = off', { transaction });
    const [rows] = await sequelize.query(`EXPLAIN ${sql.replace(/;$/, '')}`, {
      bind: [...bind],
      transaction,
    });
    return (rows as { 'QUERY PLAN': string }[]).map((row) => row['QUERY PLAN']).join('\n');
  });

const setupTickets = async (schema: string) => {
  const statements: Logged[] = [];
  const sequelize = connect(schema, statements);
  const Ticket = sequelize.define(
    'Ticket',
    {
      kind: DataTypes.TEXT,
      businessHours: DataTypes.DOUBLE,
      isEndedByPerson: DataTypes.BOOLEAN,
    },
    { tableName: 'tickets', timestamps: false },
  );
  await sequelize.sync();
  await Ticket.bulkCreate([
    { kind: 'sorting', businessHours: 1, isEndedByPerson: true },
    { kind: 'sorting', businessHours: 2, isEndedByPerson: true },
    { kind: 'sorting', businessHours: 10, isEndedByPerson: true },
    { kind: 'sorting', businessHours: 4, isEndedByPerson: true },
    { kind: 'sorting', businessHours: 100, isEndedByPerson: false },
    { kind: 'review', businessHours: 3, isEndedByPerson: true },
    { kind: 'review', businessHours: 3, isEndedByPerson: false },
    { kind: 'review', businessHours: 8, isEndedByPerson: false },
  ]);
  return { sequelize, Ticket, statements };
};

describe('ordered-set aggregates', () => {
  it('matches the raw WITHIN GROUP ... FILTER statement with grouping sets', () =>
    withSchema(async ({ schema }) => {
      const { sequelize, statements } = await setupTickets(schema);
      const expected = await sequelize.query(
        `SELECT c."kind",
           percentile_cont(0.5) WITHIN GROUP (ORDER BY c."businessHours")
             FILTER (WHERE c."kind" = 'sorting' AND c."isEndedByPerson") AS "median",
           percentile_disc(0.5) WITHIN GROUP (ORDER BY c."businessHours" DESC) AS "upper",
           mode() WITHIN GROUP (ORDER BY c."businessHours") AS "usual"
         FROM "tickets" c
         GROUP BY GROUPING SETS ((c."kind"), ())
         ORDER BY c."kind" NULLS LAST`,
        { type: 'SELECT' },
      );

      const median = filter(percentileCont(0.5, col('c.businessHours')), {
        '$c.kind$': 'sorting',
        '$c.isEndedByPerson$': true,
      });
      const rows = await sequelize.select({
        from: { c: 'tickets' },
        attributes: [
          [col('c.kind'), 'kind'],
          [median, 'median'],
          [percentileDisc<number>(0.5, col('c.businessHours'), { desc: true }), 'upper'],
          [mode<number>(col('c.businessHours')), 'usual'],
        ],
        group: [groupingSets([[col('c.kind')], []])],
        order: [[col('c.kind'), 'ASC NULLS LAST']],
      });

      expect(rows).toEqual(expected);
      expect(rows).toEqual([
        { kind: 'review', median: null, upper: 3, usual: 3 },
        { kind: 'sorting', median: 3, upper: 4, usual: 1 },
        { kind: null, median: 3, upper: 4, usual: 3 },
      ]);
      expect(statements.at(-1)?.sql).toContain(
        'percentile_cont(CAST($1 AS double precision)) WITHIN GROUP (ORDER BY "c"."businessHours") FILTER (WHERE',
      );
    }));

  it('selects through a model finder, cast to numeric', () =>
    withSchema(async ({ schema }) => {
      const { Ticket } = await setupTickets(schema);
      const rows = await Ticket.findAll({
        attributes: ['kind', [cast(percentileCont(0.25, 'businessHours'), 'numeric(10,2)'), 'q1']],
        group: ['kind'],
        order: [['kind', 'ASC']],
        raw: true,
      });
      expect(rows).toEqual([
        { kind: 'review', q1: '3.00' },
        { kind: 'sorting', q1: '2.00' },
      ]);
    }));

  it('leaves the fraction range to PostgreSQL', () =>
    withSchema(async ({ schema }) => {
      const { Ticket } = await setupTickets(schema);
      await expect(
        Ticket.findAll({ attributes: [[percentileCont(1.5, 'businessHours'), 'p']], raw: true }),
      ).rejects.toThrow('percentile value 1.5 is not between 0 and 1');
    }));
});

const raw = async (sequelize: Sequelize, transaction: Transaction, call: string) =>
  (
    await sequelize.query<{ ok: boolean }>(`SELECT ${call} AS ok`, {
      transaction,
      type: 'SELECT',
      plain: true,
    })
  )?.ok;

const twoTransactions = async (
  sequelize: Sequelize,
  body: (holder: Transaction, other: Transaction) => Promise<void>,
): Promise<void> => {
  const holder = await sequelize.transaction();
  const other = await sequelize.transaction();
  try {
    await body(holder, other);
  } finally {
    await other.rollback();
    await holder.rollback();
  }
};

// Replaced by the promise's own resolver; Node 20 has no `Promise.withResolvers`.
const unresolved = (): void => {};

const signal = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve = unresolved;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

describe('hashtext advisory lock keys', () => {
  it('takes the lock of pg_advisory_xact_lock(hashtext(...))', () =>
    withSchema(async ({ schema }) => {
      const sequelize = connect(schema);
      await twoTransactions(sequelize, async (holder, other) => {
        const id = 42;
        await holder.advisoryLock(hashtext(`bk:${id}`));
        expect(
          await raw(sequelize, other, `pg_try_advisory_xact_lock(hashtext('bk:' || 42::text))`),
        ).toBe(false);
        expect(await other.tryAdvisoryLock(hashtext('bk:42'))).toBe(false);
        expect(await other.tryAdvisoryLock(hashtext('bk:43'))).toBe(true);
        // a plain string is hashtextextended(key, 0): another lock
        expect(await other.tryAdvisoryLock('bk:42')).toBe(true);
      });
    }));

  it('takes the two-key lock with a hashtext first key', () =>
    withSchema(async ({ schema }) => {
      const sequelize = connect(schema);
      await twoTransactions(sequelize, async (holder, other) => {
        await holder.advisoryLock(hashtext('doc'), 5);
        expect(await raw(sequelize, other, `pg_try_advisory_xact_lock(hashtext('doc'), 5)`)).toBe(
          false,
        );
        expect(await other.tryAdvisoryLock(hashtext('doc'), 6)).toBe(true);
        expect(await other.tryAdvisoryLock(hashtext('doc'))).toBe(true);
      });
    }));

  it('takes the lock of hashtextextended(text, seed)', () =>
    withSchema(async ({ schema }) => {
      const sequelize = connect(schema);
      await twoTransactions(sequelize, async (holder, other) => {
        await holder.advisoryLock(hashtextextended('job', 3));
        expect(
          await raw(sequelize, other, `pg_try_advisory_xact_lock(hashtextextended('job', 3))`),
        ).toBe(false);
        expect(await other.tryAdvisoryLock(hashtextextended('job', 4))).toBe(true);
      });
    }));

  it('supports shared, session and unlock', () =>
    withSchema(async ({ schema }) => {
      const sequelize = connect(schema);
      await twoTransactions(sequelize, async (holder, other) => {
        const key = hashtext('report');
        await holder.advisoryLock(key, { shared: true, session: true });
        expect(
          await raw(sequelize, other, `pg_try_advisory_xact_lock_shared(hashtext('report'))`),
        ).toBe(true);
        expect(await other.tryAdvisoryLock(key)).toBe(false);
        expect(await holder.advisoryUnlock(key, { shared: true, session: true })).toBe(true);
      });
    }));

  it('serializes withAdvisoryLock callers and hashes columns in queries', () =>
    withSchema(async ({ schema }) => {
      const sequelize = connect(schema);
      const order: string[] = [];
      const release = signal();
      const locked = signal();
      const first = sequelize.withAdvisoryLock(hashtext('nightly'), async () => {
        locked.resolve();
        await release.promise;
        order.push('first');
      });
      await locked.promise;
      const second = sequelize.withAdvisoryLock(hashtext('nightly'), async () => {
        order.push('second');
      });
      release.resolve();
      await Promise.all([first, second]);
      expect(order).toEqual(['first', 'second']);

      const [hashed] = await sequelize.select({
        from: { v: { values: { columns: ['name'], rows: [['nightly']] } } },
        attributes: [[hashtext(col('v.name')), 'h']],
      });
      const [expected] = await sequelize.query("SELECT hashtext('nightly') AS h", {
        type: 'SELECT',
      });
      expect(hashed).toEqual(expected);
    }));
});

const setupEmails = async (schema: string) => {
  const statements: Logged[] = [];
  const sequelize = connect(schema, statements);
  await sequelize.query('CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public');
  const Email = sequelize.define(
    'Email',
    {
      subject: DataTypes.TEXT,
      fromName: DataTypes.TEXT,
      toName: DataTypes.TEXT,
      fromEmail: DataTypes.TEXT,
      toEmail: DataTypes.TEXT,
      net: DataTypes.INTEGER,
      tax: DataTypes.INTEGER,
    },
    { tableName: 'emails', timestamps: false },
  );
  await sequelize.sync();
  await Email.bulkCreate([
    {
      subject: 'cats',
      fromName: 'Ann',
      toName: 'Bob',
      fromEmail: 'ann@a',
      toEmail: 'bob@b',
      net: 10,
      tax: 2,
    },
    {
      subject: null,
      fromName: 'Cid',
      toName: 'Dee',
      fromEmail: 'cid@c',
      toEmail: 'dee@d',
      net: 5,
      tax: 1,
    },
  ]);
  // the expressions of the ddt indexes, written by hand
  await sequelize.query(
    `CREATE INDEX "emails_search" ON "emails" USING gin (to_tsvector('english',
       coalesce("subject", '') || ' ' || "fromName" || ' ' || "toName"))`,
  );
  await sequelize.query(
    `CREATE INDEX "emails_trgm" ON "emails" USING gin (("fromEmail" || ' ' || "toEmail") gin_trgm_ops)`,
  );
  return { sequelize, Email, statements };
};

describe('operation()', () => {
  const document = fn(
    'to_tsvector',
    'english',
    operation('||', fn('coalesce', col('subject'), ''), ' ', col('fromName'), ' ', col('toName')),
  );

  it('matches the GIN full-text index expression', () =>
    withSchema(async ({ schema }) => {
      const { sequelize, Email, statements } = await setupEmails(schema);
      const found = await Email.findAll({
        attributes: ['fromName'],
        where: where(document, Op.match, fn('plainto_tsquery', 'english', 'dee')),
        raw: true,
      });
      expect(found).toEqual([{ fromName: 'Cid' }]);
      const sent = statements.at(-1) ?? { sql: '', bind: [] };
      const { sql } = sent;
      expect(sql).toContain(
        `to_tsvector('english', (coalesce("subject", '') || ' ' || "fromName" || ' ' || "toName")) @@ plainto_tsquery('english', 'dee')`,
      );
      expect(await plan(sequelize, sent)).toContain('Bitmap Index Scan on emails_search');
    }));

  it('matches the trigram index expression with a bound pattern', () =>
    withSchema(async ({ schema }) => {
      const { sequelize, Email, statements } = await setupEmails(schema);
      const contact = operation('||', col('fromEmail'), ' ', col('toEmail'));
      const found = await Email.findAll({
        attributes: ['fromName'],
        where: where(contact, Op.iLike, '%bob@%'),
        order: [[contact, 'ASC']],
        raw: true,
      });
      expect(found).toEqual([{ fromName: 'Ann' }]);
      const sent = statements.at(-1) ?? { sql: '', bind: [] };
      const { sql } = sent;
      expect(sql).toContain(`WHERE ("fromEmail" || ' ' || "toEmail") ILIKE $1`);
      expect(await plan(sequelize, sent)).toContain('Bitmap Index Scan on emails_trgm');
    }));

  it('sums two aggregates and concatenates in attributes', () =>
    withSchema(async ({ schema }) => {
      const { Email } = await setupEmails(schema);
      const [totals] = await Email.findAll({
        attributes: [
          [operation('+', fn('sum', col('net')), fn('sum', col('tax'))), 'gross'],
          [operation('-', fn('sum', col('net')), 1), 'less'],
        ],
        raw: true,
      });
      expect(totals).toEqual({ gross: '18', less: '14' });
      const names = await Email.findAll({
        attributes: [[operation('||', col('fromName'), ' -> ', col('toName')), 'pair']],
        order: [['id', 'ASC']],
        raw: true,
      });
      expect(names).toEqual([{ pair: 'Ann -> Bob' }, { pair: 'Cid -> Dee' }]);
    }));

  it('concatenates tsvector and tsquery values', () =>
    withSchema(async ({ schema }) => {
      const { Email } = await setupEmails(schema);
      const vector = operation(
        '||',
        fn('to_tsvector', 'simple', col('fromName')),
        fn('to_tsvector', 'simple', col('toName')),
      );
      const query = operation(
        '||',
        fn('to_tsquery', 'simple', 'ann'),
        fn('to_tsquery', 'simple', 'dee'),
      );
      const found = await Email.findAll({
        attributes: ['fromName'],
        where: where(vector, Op.match, query),
        order: [['id', 'ASC']],
        raw: true,
      });
      expect(found).toEqual([{ fromName: 'Ann' }, { fromName: 'Cid' }]);
    }));
});

const setupEmbeddings = async (schema: string) => {
  const statements: Logged[] = [];
  const sequelize = connect(schema, statements);
  await sequelize.query('CREATE EXTENSION IF NOT EXISTS vector SCHEMA public');
  await sequelize.query(`CREATE TABLE "embeddings" ("id" serial PRIMARY KEY, "value" vector(3))`);
  await sequelize.query(
    `INSERT INTO "embeddings" ("value") VALUES ('[1,0,0]'), ('[0,1,0]'), ('[0.9,0.1,0]'), ('[0,0,1]')`,
  );
  await sequelize.query(
    `CREATE INDEX "embeddings_l2" ON "embeddings" USING hnsw ("value" vector_l2_ops)`,
  );
  const Embedding = sequelize.define(
    'Embedding',
    { value: DataTypes.TEXT },
    { tableName: 'embeddings', timestamps: false },
  );
  return { sequelize, Embedding, statements };
};

describe.skipIf(!hasVector)('vectorDistance() with pgvector', () => {
  it('orders like the raw statement and keeps the index usable', () =>
    withSchema(async ({ schema }) => {
      const { sequelize, Embedding, statements } = await setupEmbeddings(schema);
      const queryVector = [1, 0.05, 0];
      const expected = await sequelize.query(
        `SELECT e."id" FROM "embeddings" e ORDER BY e."value" <-> CAST(:queryVector AS vector) LIMIT 2`,
        { replacements: { queryVector: '[1,0.05,0]' }, type: 'SELECT' },
      );
      const rows = await sequelize.select({
        from: { e: 'embeddings' },
        attributes: [[col('e.id'), 'id']],
        order: [[vectorDistance(col('e.value'), queryVector), 'ASC']],
        limit: 2,
      });
      expect(rows).toEqual(expected);
      expect(rows).toEqual([{ id: 1 }, { id: 3 }]);
      const sent = statements.at(-1) ?? { sql: '', bind: [] };
      const { sql } = sent;
      expect(sql).toContain('ORDER BY "e"."value" <-> CAST($1 AS vector) ASC LIMIT');
      expect(await plan(sequelize, sent)).toContain('Index Scan using embeddings_l2');
      void Embedding;
    }));

  it('selects every metric as an attribute', () =>
    withSchema(async ({ schema }) => {
      const { Embedding } = await setupEmbeddings(schema);
      const [row] = await Embedding.findAll({
        attributes: [
          [vectorDistance(col('value'), [0, 1, 0]), 'l2'],
          [vectorDistance(col('value'), '[0,1,0]', 'cosine'), 'cosine'],
          [vectorDistance(col('value'), [0, 1, 0], 'innerProduct'), 'inner'],
          [vectorDistance(col('value'), [0, 1, 0], 'l1'), 'l1'],
        ],
        where: { id: 1 },
        raw: true,
      });
      expect(row).toEqual({ l2: Math.SQRT2, cosine: 1, inner: -0, l1: 2 });
    }));
});
