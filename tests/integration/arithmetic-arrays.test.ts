import { afterEach, describe, expect, it } from 'vitest';
import {
  DataTypes,
  Op,
  Sequelize,
  arrayAgg,
  arrayElement,
  arrayOf,
  arrayOfQuery,
  caseWhen,
  cast,
  col,
  fn,
  operation,
  stringAgg,
  where,
} from '../../src/index.ts';
import { testDatabaseUrl } from '../support/db-url.ts';
import { withSchema } from '../support/with-schema.ts';

const opened: Sequelize[] = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((sequelize) => sequelize.close()));
});

const connect = (schema: string, statements: string[] = []): Sequelize => {
  const sequelize = new Sequelize(testDatabaseUrl(), {
    logging: (sql) => statements.push(sql),
    dialectOptions: { options: `-c search_path=${schema},public` },
  });
  opened.push(sequelize);
  return sequelize;
};

const setup = async (schema: string) => {
  const statements: string[] = [];
  const sequelize = connect(schema, statements);
  const Payment = sequelize.define(
    'Payment',
    {
      owner: DataTypes.TEXT,
      reviewer: DataTypes.TEXT,
      amount: DataTypes.DOUBLE,
      cap: DataTypes.DOUBLE,
      rate: DataTypes.DOUBLE,
      startedAt: DataTypes.DATE,
      label: DataTypes.TEXT,
    },
    { tableName: 'payments', timestamps: false },
  );
  await sequelize.sync();
  await Payment.bulkCreate([
    { owner: 'a@x.io', reviewer: 'b@x.io', amount: -50, cap: 3, rate: 0.1, label: 'low' },
    { owner: 'a@x.io', reviewer: 'c@x.io', amount: 200, cap: 30, rate: 0.1, label: 'high' },
    { owner: 'd@x.io', reviewer: 'b@x.io', amount: 10, cap: 5, rate: 0.5, label: 'low' },
  ]);
  return { sequelize, Payment, statements };
};

describe('arithmetic and unary operators', () => {
  it('orders by the negated amount and computes a fee like the raw statement', () =>
    withSchema(async ({ schema }) => {
      const { sequelize, Payment } = await setup(schema);
      const fee = operation<number>(
        '-',
        fn('abs', col('amount')),
        fn('least', col('cap'), operation('*', fn('abs', col('amount')), col('rate'))),
      );
      const rows = await Payment.findAll({
        attributes: ['id', [fee, 'net'], [operation('/', col('amount'), 4), 'quarter']],
        order: [[operation('-', col('amount')), 'ASC']],
        raw: true,
      });
      const [expected] = await sequelize.query(
        `SELECT "id", (abs("amount") - least("cap", (abs("amount") * "rate"))) AS "net",
                ("amount" / 4) AS "quarter"
           FROM payments ORDER BY (- "amount") ASC`,
      );
      expect(rows).toEqual(expected);
      expect(rows.map((row) => (row as unknown as { id: number }).id)).toEqual([2, 3, 1]);
      expect(rows[0]).toMatchObject({ net: 180, quarter: 50 });
    }));

  it('adds an interval to a timestamp and negates a subquery', () =>
    withSchema(async ({ schema }) => {
      const { Payment } = await setup(schema);
      await Payment.update({ startedAt: new Date('2026-01-01T00:00:00Z') }, { where: {} });
      const [row] = (await Payment.findAll({
        attributes: [
          [operation('+', col('startedAt'), cast('1 day', 'interval')), 'next'],
          [
            operation('-', Payment.subquery({ attributes: [[fn('max', col('amount')), 'm']] })),
            'neg',
          ],
        ],
        limit: 1,
        raw: true,
      })) as unknown as { next: Date; neg: number }[];
      expect(row?.next.toISOString()).toBe('2026-01-02T00:00:00.000Z');
      expect(row?.neg).toBe(-200);
    }));
});

describe('array expressions', () => {
  it('takes one element of an ordered array_agg', () =>
    withSchema(async ({ schema }) => {
      const { Payment } = await setup(schema);
      const largest = arrayElement(
        arrayAgg<number>('amount', { orderBy: [['amount', 'DESC']] }),
        1,
      );
      const rows = await Payment.findAll({
        attributes: ['label', [largest, 'largest']],
        group: ['label'],
        order: ['label'],
        raw: true,
      });
      expect(rows).toEqual([
        { label: 'high', largest: 200 },
        { label: 'low', largest: 10 },
      ]);
    }));

  it('unnests ARRAY[...] over columns and uses it inside fn()', () =>
    withSchema(async ({ schema }) => {
      const { sequelize } = await setup(schema);
      const rows = await sequelize.select<{ email: string; n: string }>({
        from: {
          p: 'payments',
          e: {
            function: 'unnest',
            args: [arrayOf<string>(col('p.owner'), col('p.reviewer'))],
            columns: ['email'],
          },
        },
        attributes: ['e.email', [fn('count', col('*')), 'n']],
        group: ['e.email'],
        order: [[col('e.email'), 'ASC']],
      });
      expect(rows).toEqual([
        { email: 'a@x.io', n: '2' },
        { email: 'b@x.io', n: '2' },
        { email: 'c@x.io', n: '1' },
        { email: 'd@x.io', n: '1' },
      ]);
      const [row] = await sequelize.select<{ joined: string }>({
        attributes: [[fn('array_to_string', arrayOf('a', 'b', 'c'), '-'), 'joined']],
      });
      expect(row?.joined).toBe('a-b-c');
    }));

  it('builds ARRAY(SELECT ...) and orders by a correlated string_agg(DISTINCT)', () =>
    withSchema(async ({ schema }) => {
      const { sequelize, Payment } = await setup(schema);
      const correlated = (select: Parameters<typeof sequelize.subquery>[0]) =>
        sequelize.subquery({
          from: { r: 'payments' },
          where: where(col('r.owner'), Op.eq, col('Payment.owner')),
          ...select,
        });
      const reviewers = arrayOfQuery<string>(
        correlated({
          attributes: ['r.reviewer'],
          group: ['r.reviewer'],
          order: [[col('r.reviewer'), 'ASC']],
        }),
      );
      const names = correlated({
        attributes: [
          [
            stringAgg(col('r.reviewer'), ',', {
              distinct: true,
              orderBy: [[col('r.reviewer'), 'ASC']],
            }),
            's',
          ],
        ],
      });
      const rows = await Payment.findAll({
        attributes: ['owner', [reviewers, 'reviewers']],
        group: ['owner'],
        order: [[names, 'DESC']],
        raw: true,
      });
      expect(rows).toEqual([
        { owner: 'a@x.io', reviewers: ['b@x.io', 'c@x.io'] },
        { owner: 'd@x.io', reviewers: ['b@x.io'] },
      ]);
    }));
});

describe('update with CASE', () => {
  it('sets a column to a CASE of the same row', () =>
    withSchema(async ({ schema }) => {
      const { Payment } = await setup(schema);
      await Payment.update(
        {
          label: caseWhen()
            .when({ amount: { [Op.gt]: 100 } }, 'big')
            .else(col('label')),
          cap: operation('*', col('cap'), 2),
        },
        { where: {} },
      );
      const rows = await Payment.findAll({
        attributes: ['label', 'cap'],
        order: ['id'],
        raw: true,
      });
      expect(rows).toEqual([
        { label: 'low', cap: 6 },
        { label: 'big', cap: 60 },
        { label: 'low', cap: 10 },
      ]);
    }));
});

describe('quoted function names', () => {
  it('calls a mixed-case function', () =>
    withSchema(async ({ schema, client }) => {
      const { Payment } = await setup(schema);
      await client.query(
        `CREATE FUNCTION "checkChannelOfDescription"(label text) RETURNS boolean
           LANGUAGE sql IMMUTABLE AS $$ SELECT label = 'low' $$`,
      );
      const rows = await Payment.findAll({
        attributes: ['id'],
        where: where(fn('"checkChannelOfDescription"', col('label')), true),
        order: ['id'],
        raw: true,
      });
      expect(rows).toEqual([{ id: 1 }, { id: 3 }]);
    }));
});

describe('SELECT without FROM', () => {
  it('selects a constant row and a computed one', () =>
    withSchema(async ({ schema }) => {
      const { sequelize } = await setup(schema);
      const rows = await sequelize.select({
        attributes: [
          [cast(1, 'integer'), 'one'],
          [operation('*', 6, 7), 'answer'],
        ],
      });
      expect(rows).toEqual([{ one: 1, answer: 42 }]);
    }));
});

describe('group by position', () => {
  it('groups by a select-list item that holds a bound parameter', () =>
    withSchema(async ({ schema }) => {
      const { Payment } = await setup(schema);
      const bucket = fn('greatest', col('cap'), 4);
      const rows = await Payment.findAll({
        attributes: [
          [bucket, 'bucket'],
          [fn('count', col('*')), 'n'],
        ],
        group: [{ position: 1 }],
        order: [[col('bucket'), 'ASC']],
        raw: true,
      });
      expect(rows).toEqual([
        { bucket: 4, n: '1' },
        { bucket: 5, n: '1' },
        { bucket: 30, n: '1' },
      ]);
    }));

  it('groups by an alias and by several positions', () =>
    withSchema(async ({ schema }) => {
      const { Payment, sequelize } = await setup(schema);
      const byAlias = await Payment.findAll({
        attributes: [
          [fn('upper', col('label')), 'big'],
          [fn('count', col('*')), 'n'],
        ],
        group: ['big'],
        order: ['big'],
        raw: true,
      });
      expect(byAlias).toEqual([
        { big: 'HIGH', n: '1' },
        { big: 'LOW', n: '2' },
      ]);
      const rows = await sequelize.select({
        from: { p: 'payments' },
        attributes: ['p.owner', 'p.label', [fn('count', col('*')), 'n']],
        group: [{ position: 1 }, { position: 2 }],
        order: [
          [col('p.owner'), 'ASC'],
          [col('p.label'), 'ASC'],
        ],
      });
      expect(rows).toHaveLength(3);
    }));
});
