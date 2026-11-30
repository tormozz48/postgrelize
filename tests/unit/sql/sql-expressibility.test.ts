import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  DataTypes,
  Op,
  Sequelize,
  caseWhen,
  cast,
  col,
  filter,
  fn,
  mode,
  operation,
  percentileCont,
  percentileDisc,
  vectorDistance,
  where,
  type ExpressionResult,
  type FindOptions,
} from '../../../src/index.ts';

const sequelize = new Sequelize('postgres://u:p@localhost:1/db', { logging: false });
const Email = sequelize.define(
  'Email',
  {
    subject: DataTypes.TEXT,
    fromName: DataTypes.TEXT,
    toName: DataTypes.TEXT,
    hours: { type: DataTypes.DOUBLE, field: 'business_hours' },
  },
  { timestamps: false },
);

const sql = (options: FindOptions): string =>
  sequelize
    .getQueryInterface()
    .queryGenerator.selectQuery(Email.getTableName(), options as never, Email as never);

const selected = (expression: unknown): string =>
  sql({ attributes: [[expression as never, 'x']] }).replace(/^SELECT (.*) AS "x" FROM .*$/, '$1');

describe('ordered-set aggregates', () => {
  it('renders WITHIN GROUP with a typed fraction', () => {
    expect(selected(percentileCont(0.5, col('c.businessHours')))).toBe(
      'percentile_cont(CAST(0.5 AS double precision)) WITHIN GROUP (ORDER BY "c"."businessHours")',
    );
    expect(selected(percentileDisc(0.9, 'hours', { desc: true }))).toBe(
      'percentile_disc(CAST(0.9 AS double precision)) WITHIN GROUP (ORDER BY "Email"."business_hours" DESC)',
    );
    expect(selected(mode('subject'))).toBe('mode() WITHIN GROUP (ORDER BY "Email"."subject")');
  });

  it('composes with filter() and cast()', () => {
    const median = filter(percentileCont(0.5, col('c.businessHours')), {
      '$c.kind$': 'sorting',
      '$c.isEndedByPerson$': true,
    });
    expect(selected(cast(median, 'numeric'))).toBe(
      'CAST(percentile_cont(CAST(0.5 AS double precision)) WITHIN GROUP (ORDER BY "c"."businessHours")' +
        ` FILTER (WHERE ("c"."kind" = 'sorting' AND "c"."isEndedByPerson" = true)) AS numeric)`,
    );
    expectTypeOf<ExpressionResult<typeof median>>().toEqualTypeOf<number | null>();
    expectTypeOf<ExpressionResult<ReturnType<typeof mode<string>>>>().toEqualTypeOf<
      string | null
    >();
  });

  it('rejects a fraction that is not a finite number', () => {
    expect(() => percentileCont(Number.NaN, 'hours')).toThrow('Invalid percentile fraction');
    expect(() => percentileDisc('0.5' as never, 'hours')).toThrow('Invalid percentile fraction');
  });
});

describe('operation()', () => {
  it('renders a left-to-right chain with inlined constants, in parentheses', () => {
    const document = fn(
      'to_tsvector',
      'english',
      operation(
        '||',
        fn('coalesce', col('er.subject'), ''),
        ' ',
        col('er.fromName'),
        ' ',
        col('er.toName'),
      ),
    );
    expect(selected(document)).toBe(
      `to_tsvector('english', (coalesce("er"."subject", '') || ' ' || "er"."fromName" || ' ' || "er"."toName"))`,
    );
    expect(selected(operation('+', fn('sum', col('a')), fn('sum', col('b'))))).toBe(
      '(sum("a") + sum("b"))',
    );
    expect(selected(operation('-', col('a'), -1, 2n))).toBe('("a" - -1 - 2)');
  });

  it('parenthesizes nested operations and escapes constants', () => {
    expect(selected(operation('-', col('a'), operation('+', col('b'), 1)))).toBe(
      '("a" - ("b" + 1))',
    );
    expect(selected(operation('||', col('a'), "it's", 'back\\slash'))).toBe(
      `("a" || 'it''s' || E'back\\\\slash')`,
    );
  });

  it('works in where, order, caseWhen and over subqueries', () => {
    const name = operation('||', col('fromName'), ' ', col('toName'));
    const query = sql({
      attributes: ['subject'],
      where: where(name, Op.iLike, '%ann%'),
      order: [[name, 'DESC']],
    });
    expect(query).toContain(`WHERE ("fromName" || ' ' || "toName") ILIKE '%ann%'`);
    expect(query).toContain(`ORDER BY ("fromName" || ' ' || "toName") DESC`);
    expect(selected(caseWhen().when({ subject: null }, name).else(col('subject')))).toBe(
      `CASE WHEN "Email"."subject" IS NULL THEN ("fromName" || ' ' || "toName") ELSE "subject" END`,
    );
    const counted = Email.subquery({ attributes: [[fn('count', col('*')), 'n']] });
    expect(selected(operation('+', counted, 1))).toBe(
      '((SELECT count(*) AS "n" FROM "Emails" AS "Email") + 1)',
    );
  });

  it('accepts only allowlisted operators and constant operands', () => {
    expect(() => operation('*' as never, col('a'), 1)).toThrow('Invalid operator: *');
    expect(() => operation('||; DROP' as never, col('a'), 1)).toThrow('Invalid operator');
    expect(() => operation('||', col('a'))).toThrow('needs at least two operands');
    expect(() => operation('||', col('a'), null as never)).toThrow('Invalid operand: null');
    expect(() => operation('+', col('a'), Number.POSITIVE_INFINITY)).toThrow('Invalid operand');
    expect(() => operation('||', col('a'), ['x'] as never)).toThrow('Invalid operand');
  });
});

describe('vectorDistance()', () => {
  it('binds the vector cast to vector, with the operator of the metric', () => {
    expect(selected(vectorDistance(col('e.value'), [1, 2.5]))).toBe(
      `"e"."value" <-> CAST('[1,2.5]' AS vector)`,
    );
    expect(selected(vectorDistance(col('e.value'), '[1,2]', 'cosine'))).toBe(
      `"e"."value" <=> CAST('[1,2]' AS vector)`,
    );
    expect(selected(vectorDistance(col('v'), col('w'), 'innerProduct'))).toBe('"v" <#> "w"');
    expect(selected(vectorDistance(col('v'), [0], 'l1'))).toBe(`"v" <+> CAST('[0]' AS vector)`);
  });

  it('rejects unknown metrics, bad vectors and non-expression columns', () => {
    expect(() => vectorDistance(col('v'), [1], 'hamming' as never)).toThrow(
      'Invalid vector metric',
    );
    expect(() => vectorDistance(col('v'), [], 'l2')).toThrow('non-empty list');
    expect(() => vectorDistance(col('v'), [Number.NaN])).toThrow('finite numbers');
    expect(() => vectorDistance(col('v'), 5 as never)).toThrow('Invalid vector');
    expect(() => vectorDistance('value' as never, [1])).toThrow('needs an expression');
    expect(() => vectorDistance(col('v'), [1], 'toString' as never)).toThrow(
      'Invalid vector metric',
    );
  });

  it('allows the vector type in attribute casts', () => {
    expect(sql({ where: { 'subject::vector': '[1]' } as never })).toContain(
      `CAST("Email"."subject" AS vector) = '[1]'`,
    );
  });
});
