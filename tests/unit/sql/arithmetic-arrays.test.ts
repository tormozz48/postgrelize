import { describe, expect, expectTypeOf, it } from 'vitest';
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
  vectorDistance,
  where,
  type ExpressionResult,
  type FindOptions,
} from '../../../src/index.ts';
import { cteBuilder, joinSources, sqlCompiler } from '../../../src/model/model-services.ts';
import type { UpdateValues } from '../../../src/model/types.ts';
import type { SourceQueryOptions } from '../../../src/model/source-query-options.ts';
import { SourceSelectBuilder } from '../../../src/model/source-select-builder.ts';

const sequelize = new Sequelize('postgres://u:p@localhost:1/db', { logging: false });
const Entry = sequelize.define(
  'Entry',
  { title: DataTypes.TEXT, amount: DataTypes.DECIMAL, ids: DataTypes.ARRAY(DataTypes.INTEGER) },
  { timestamps: false },
);

const sql = (options: FindOptions): string =>
  sequelize
    .getQueryInterface()
    .queryGenerator.selectQuery(Entry.getTableName(), options as never, Entry as never);

const selected = (expression: unknown): string =>
  sql({ attributes: [[expression as never, 'x']] }).replace(/^SELECT (.*) AS "x" FROM .*$/, '$1');

const builder = new SourceSelectBuilder(joinSources, cteBuilder);
const compile = (options: SourceQueryOptions) => sqlCompiler.compile(builder.build(options));

describe('operation() arithmetic and unary minus', () => {
  it('renders * and / left to right in parentheses', () => {
    expect(selected(operation('*', col('qty'), col('price'), 2))).toBe('("qty" * "price" * 2)');
    expect(selected(operation('/', fn('sum', col('a')), 4))).toBe('(sum("a") / 4)');
  });

  it('renders the unary minus with one operand', () => {
    expect(selected(operation('-', col('amount')))).toBe('(- "amount")');
    expect(selected(operation('-', operation('-', col('amount'))))).toBe('(- (- "amount"))');
    expect(sql({ attributes: ['id'], order: [[operation('-', col('amount')), 'ASC']] })).toContain(
      'ORDER BY (- "amount") ASC',
    );
  });

  it('keeps the exact nesting of a fee formula', () => {
    const fee = operation(
      '-',
      fn('abs', col('amount')),
      fn('least', col('cap'), operation('*', fn('abs', col('amount')), col('rate'))),
    );
    expect(selected(fee)).toBe('(abs("amount") - least("cap", (abs("amount") * "rate")))');
  });

  it('adds an interval to a timestamp', () => {
    expect(selected(operation('+', col('startedAt'), cast('1 day', 'interval')))).toBe(
      `("startedAt" + CAST('1 day' AS interval))`,
    );
  });

  it('works over a subquery and an aggregate', () => {
    const total = Entry.subquery({ attributes: [[fn('sum', col('amount')), 'n']] });
    expect(selected(operation('/', fn('sum', col('amount')), total))).toBe(
      '(sum("amount") / (SELECT sum("amount") AS "n" FROM "Entries" AS "Entry"))',
    );
  });

  it('rejects unary operators other than minus, and unknown operators', () => {
    expect(() => operation('+', col('a'))).toThrow('needs at least two operands');
    expect(() => operation('*', col('a'))).toThrow('needs at least two operands');
    expect(() => operation('-')).toThrow('needs at least one operand');
    expect(() => operation('%' as never, col('a'), 1)).toThrow('Invalid operator: %');
    expect(() => operation('*/ ; --' as never, col('a'), 1)).toThrow('Invalid operator');
    expect(() => operation('-', null as never)).toThrow('Invalid operand');
  });
});

describe('operators around an operator-rendering expression', () => {
  it('parenthesizes vectorDistance() as an operand', () => {
    const distance = vectorDistance(col('e.value'), '[1,2]');
    expect(selected(operation('+', distance, 0))).toBe(
      `(("e"."value" <-> CAST('[1,2]' AS vector)) + 0)`,
    );
    expect(selected(operation('-', distance))).toBe(
      `(- ("e"."value" <-> CAST('[1,2]' AS vector)))`,
    );
    expect(selected(where(distance, '<', 0.5))).toBe(
      `("e"."value" <-> CAST('[1,2]' AS vector)) < 0.5`,
    );
  });

  it('leaves a standalone vectorDistance() as it was', () => {
    expect(selected(vectorDistance(col('e.value'), [1]))).toBe(
      `"e"."value" <-> CAST('[1]' AS vector)`,
    );
  });
});

describe('arrayElement()', () => {
  it('subscripts an aggregate with its ORDER BY', () => {
    const first = arrayElement(arrayAgg('id', { orderBy: [['title', 'DESC']] }), 1);
    expect(selected(first)).toBe('(array_agg("Entry"."id" ORDER BY "Entry"."title" DESC))[1]');
    expectTypeOf<ExpressionResult<typeof first>>().toEqualTypeOf<unknown>();
    const typed = arrayElement(arrayAgg<number>('id'), 1);
    expectTypeOf<ExpressionResult<typeof typed>>().toEqualTypeOf<number | null>();
  });

  it('subscripts an attribute name, a column and an operation', () => {
    expect(selected(arrayElement('ids', 2))).toBe('("Entry"."ids")[2]');
    expect(selected(arrayElement(col('e.tags'), 1))).toBe('("e"."tags")[1]');
    expect(selected(arrayElement(operation('||', col('a'), col('b')), 1))).toBe(
      '(("a" || "b"))[1]',
    );
  });

  it('rejects an index that is not a safe integer', () => {
    expect(() => arrayElement('ids', 1.5)).toThrow('Invalid array subscript');
    expect(() => arrayElement('ids', Number.NaN)).toThrow('Invalid array subscript');
    expect(() => arrayElement('ids', '1; DROP' as never)).toThrow('Invalid array subscript');
  });
});

describe('arrayOf() and arrayOfQuery()', () => {
  it('builds ARRAY[...] over columns, calls and constants', () => {
    expect(selected(arrayOf(col('a'), fn('lower', col('b')), 'x', 3, 2n, true))).toBe(
      `ARRAY["a", lower("b"), 'x', 3, 2, true]`,
    );
    expect(selected(arrayOf(`it's`))).toBe(`ARRAY['it''s']`);
  });

  it('is an argument of fn() and of a function source', () => {
    expect(selected(fn('array_length', arrayOf(col('a'), col('b')), 1))).toBe(
      'array_length(ARRAY["a", "b"], 1)',
    );
    expect(
      compile({
        from: {
          e: { function: 'unnest', args: [arrayOf(col('o.a'), col('o.b'))], columns: ['v'] },
        },
        attributes: ['e.v'],
      }).text,
    ).toBe('SELECT "e"."v" FROM "unnest"(ARRAY["o"."a", "o"."b"]) AS "e"("v")');
  });

  it('builds ARRAY(SELECT ...)', () => {
    const tags = arrayOfQuery<number>(Entry.subquery({ attributes: ['id'], order: ['id'] }));
    expect(selected(tags)).toBe(
      'ARRAY (SELECT "Entry"."id" FROM "Entries" AS "Entry" ORDER BY "Entry"."id")',
    );
  });

  it('rejects empty input, null, objects and a non-subquery', () => {
    expect(() => arrayOf()).toThrow('at least one item');
    expect(() => arrayOf(null as never)).toThrow('Invalid array item: null');
    expect(() => arrayOf({} as never)).toThrow('Invalid array item');
    expect(() => arrayOf(Number.NaN)).toThrow('Invalid array item');
    expect(() => arrayOfQuery('select 1' as never)).toThrow('needs a subquery');
  });
});

describe('quoted function names', () => {
  it('renders a mixed-case name and a qualified one as quoted', () => {
    expect(selected(fn('"checkChannelOfDescription"', col('id')))).toBe(
      '"checkChannelOfDescription"("id")',
    );
    expect(selected(fn('"subscriptions_pickForService"', col('id'), 5))).toBe(
      '"subscriptions_pickForService"("id", 5)',
    );
    expect(selected(fn('app."pickIt"', col('id')))).toBe('app."pickIt"("id")');
    expect(selected(fn('lower', col('id')))).toBe('lower("id")');
  });

  it('rejects names that could leave the quotes', () => {
    for (const name of [
      '"a"b',
      '"a b"',
      '"a""b"',
      '"a"; DROP TABLE t; --"',
      '""',
      '"1a"',
      '"a',
      'a"',
      '"a"."b"."c"',
      '"a-b"',
      '"a\nb"',
    ]) {
      expect(() => fn(name)).toThrow('Invalid function name');
    }
  });
});

describe('SELECT without FROM', () => {
  it('renders a constant row', () => {
    expect(compile({ attributes: [[cast(1, 'integer'), 'one']] }).text).toBe(
      'SELECT CAST($1 AS integer) AS "one"',
    );
    expect(compile({ attributes: [[fn('now'), 'at']], where: { x: 1 } }).text).toContain(
      'SELECT now() AS "at" WHERE',
    );
  });

  it('works as a subquery operand', () => {
    const one = sequelize.subquery({ attributes: [[operation('*', 6, 7), 'n']] });
    expect(selected(one)).toBe('(SELECT (6 * 7) AS "n")');
  });

  it('still needs attributes, and a from source when joins are given', () => {
    expect(() => compile({})).toThrow('Without from');
    expect(() => compile({ from: {}, attributes: ['x'] })).toThrow(
      'from needs at least one source',
    );
    expect(() =>
      compile({ attributes: ['x'], joins: { j: { source: 'jt', on: { a: 1 } } } }),
    ).toThrow('Without from');
  });
});

describe('group by position', () => {
  it('renders the ordinal in finders and source selects', () => {
    expect(
      sql({
        attributes: [
          [fn('date_trunc', 'month', col('createdAt')), 'month'],
          [fn('count', col('*')), 'n'],
        ],
        group: [{ position: 1 }],
      }),
    ).toContain('GROUP BY 1');
    expect(
      compile({
        from: { t: 'things' },
        attributes: ['t.a', [fn('count', col('*')), 'n']],
        group: [{ position: 1 }, 't.b', { position: 2 }],
      }).text,
    ).toContain('GROUP BY 1, "t"."b", 2');
  });

  it('keeps the select-list parameters out of the group', () => {
    const query = sequelize.getQueryInterface().queryGenerator.selectQuery(
      Entry.getTableName(),
      {
        attributes: [[fn('coalesce', col('title'), 5), 'k']],
        group: [{ position: 1 }],
      } as never,
      Entry as never,
    );
    expect(query).toContain('GROUP BY 1');
  });

  it('accepts an alias like before', () => {
    expect(sql({ attributes: [[col('title'), 't']], group: ['t'] })).toContain('GROUP BY "t"');
  });

  it('rejects invalid positions', () => {
    for (const position of [0, -1, 1.5, Number.NaN, '1; DROP' as never, undefined as never]) {
      expect(() => sql({ attributes: ['id'], group: [{ position }] })).toThrow(
        'Invalid group item',
      );
    }
    expect(() => sql({ attributes: ['id'], group: [{ position: 1, extra: 1 } as never] })).toThrow(
      'Invalid group item',
    );
  });
});

describe('update values', () => {
  it('types accept any expression, a CASE included', () => {
    const values: UpdateValues<{ title: string; amount: number }> = {
      title: caseWhen()
        .when({ amount: { [Op.gt]: 1 } }, 'big')
        .else(col('title')),
      amount: operation('*', col('amount'), 2),
    };
    expect(values.title).toBeDefined();
  });
});
