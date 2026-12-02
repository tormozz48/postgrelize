import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DataTypes,
  arrayElement,
  arrayOf,
  col,
  fn,
  hashtext,
  hashtextextended,
  mode,
  operation,
  percentileCont,
  percentileDisc,
  vectorDistance,
  type Sequelize,
} from '../../../src/index.ts';
import {
  PAYLOADS,
  propertyParameters,
  settle,
  textValue,
  withCanary,
} from '../../support/injection.ts';

const codeOf = (result: unknown): string | undefined =>
  (result as { original?: { code?: string } } | undefined)?.original?.code;

const defineItem = async (sequelize: Sequelize) => {
  const Item = sequelize.define(
    'Item',
    { code: DataTypes.TEXT, amount: DataTypes.INTEGER },
    { timestamps: false },
  );
  await Item.sync();
  await Item.create({ code: 'a', amount: 1 });
  return Item;
};

describe('operation() writes constants as escaped literals and allowlists the operator', () => {
  it('keeps every payload constant a plain string', () =>
    withCanary(async ({ sequelize }) => {
      const Item = await defineItem(sequelize);
      for (const payload of PAYLOADS) {
        const rows = await Item.findAll({
          attributes: [[operation('||', payload, col('code'), payload), 'echo']],
          raw: true,
        });
        expect(rows).toEqual([{ echo: `${payload}a${payload}` }]);
      }
    }));

  it('round-trips arbitrary strings', () =>
    withCanary(async ({ sequelize }) => {
      const Item = await defineItem(sequelize);
      await fc.assert(
        fc.asyncProperty(textValue(), async (value) => {
          const rows = await Item.findAll({
            attributes: [[operation('||', col('code'), value), 'echo']],
            raw: true,
          });
          expect(rows).toEqual([{ echo: `a${value}` }]);
        }),
        propertyParameters(),
      );
    }));

  it('rejects every payload as an operator before running SQL', () => {
    for (const payload of PAYLOADS) {
      expect(() => operation(payload as never, col('code'), 1)).toThrow('Invalid operator');
    }
  });
});

describe('ordered-set aggregates bind the fraction and resolve the order target', () => {
  it('rejects a payload fraction and keeps a payload attribute an identifier', () =>
    withCanary(async ({ sequelize }) => {
      const Item = await defineItem(sequelize);
      for (const payload of PAYLOADS) {
        expect(() => percentileCont(payload as never, 'amount')).toThrow('fraction');
        const outcome = await settle(
          Item.findAll({ attributes: [[percentileDisc(0.5, payload), 'p']], raw: true }),
        );
        expect(codeOf(outcome)).not.toBe('42601');
        const usual = await settle(
          Item.findAll({ attributes: [[mode(col(payload)), 'm']], raw: true }),
        );
        expect(codeOf(usual)).not.toBe('42601');
      }
    }));
});

describe('hashtext advisory lock keys bind their text', () => {
  it('locks hashtext(text) of arbitrary strings, as raw SQL with a bound value does', () =>
    withCanary(async ({ sequelize }) => {
      await fc.assert(
        fc.asyncProperty(textValue(), async (value) => {
          const holder = await sequelize.transaction();
          const other = await sequelize.transaction();
          try {
            await holder.advisoryLock(hashtext(value));
            await holder.advisoryLock(hashtextextended(value, 5));
            const row = await sequelize.query<{ one: boolean; wide: boolean }>(
              'SELECT pg_try_advisory_xact_lock(hashtext($1)) AS one,' +
                ' pg_try_advisory_xact_lock(hashtextextended($1, 5)) AS wide',
              { bind: [value], transaction: other, type: 'SELECT', plain: true },
            );
            expect(row).toEqual({ one: false, wide: false });
          } finally {
            await other.rollback();
            await holder.rollback();
          }
        }),
        { ...propertyParameters(), numRuns: 20 },
      );
    }));

  it('runs every payload as a key without SQL errors', () =>
    withCanary(async ({ sequelize }) => {
      await sequelize.transaction(async (transaction) => {
        for (const payload of PAYLOADS) {
          await transaction.advisoryLock(hashtext(payload), 1);
          expect(await transaction.tryAdvisoryLock(hashtextextended(payload))).toBe(true);
        }
      });
    }));
});

describe('vectorDistance() binds the vector and allowlists the metric', () => {
  it('never lets a payload vector or metric run as SQL', () =>
    withCanary(async ({ sequelize }) => {
      const Item = await defineItem(sequelize);
      for (const payload of PAYLOADS) {
        expect(() => vectorDistance(col('code'), '[1]', payload as never)).toThrow('metric');
        const outcome = await settle(
          Item.findAll({ order: [[vectorDistance(col('code'), payload), 'ASC']] }),
        );
        // 42704 without pgvector, 22P02 (bad vector text) or 42883 (no operator for text) with it
        expect(outcome).toBeInstanceOf(Error);
        expect(codeOf(outcome)).not.toBe('42601');
      }
    }));
});

describe('arrayOf() writes constants as escaped literals', () => {
  it('keeps every payload constant a plain string element', () =>
    withCanary(async ({ sequelize }) => {
      const Item = await defineItem(sequelize);
      for (const payload of PAYLOADS) {
        const rows = await Item.findAll({
          attributes: [[arrayOf(payload, col('code')), 'items']],
          raw: true,
        });
        expect(rows).toEqual([{ items: [payload, 'a'] }]);
      }
    }));

  it('round-trips arbitrary strings', () =>
    withCanary(async ({ sequelize }) => {
      const Item = await defineItem(sequelize);
      await fc.assert(
        fc.asyncProperty(textValue(), async (value) => {
          const rows = await Item.findAll({
            attributes: [[arrayElement(arrayOf(value), 1), 'first']],
            raw: true,
          });
          expect(rows).toEqual([{ first: value }]);
        }),
        propertyParameters(),
      );
    }));
});

describe('arrayElement() subscripts with a validated integer and resolves its array', () => {
  it('rejects every payload as an index and keeps a payload array an identifier', () =>
    withCanary(async ({ sequelize }) => {
      const Item = await defineItem(sequelize);
      for (const payload of PAYLOADS) {
        expect(() => arrayElement('code', payload as never)).toThrow('Invalid array subscript');
        const outcome = await settle(
          Item.findAll({ attributes: [[arrayElement(payload, 1), 'x']], raw: true }),
        );
        expect(codeOf(outcome)).not.toBe('42601');
      }
    }));
});

describe('quoted function names stay inside their quotes', () => {
  it('rejects every payload, quoted or not, before running SQL', () => {
    for (const payload of PAYLOADS.filter((item) => !/^\w+$/.test(item))) {
      expect(() => fn(payload)).toThrow('Invalid function name');
      expect(() => fn(`"${payload}"`)).toThrow('Invalid function name');
    }
  });

  it('accepts only identifier characters inside the quotes', () => {
    fc.assert(
      fc.property(textValue(), (value) => {
        const name = `"${value}"`;
        const valid = /^"[A-Za-z_][A-Za-z0-9_]*"$/.test(name);
        const built = (): string => {
          try {
            return fn(name).fn;
          } catch {
            return 'rejected';
          }
        };
        expect(built()).toBe(valid ? name : 'rejected');
      }),
      propertyParameters(),
    );
  });
});

describe('group by position takes a validated integer', () => {
  it('rejects every payload as a position before running SQL', () =>
    withCanary(async ({ sequelize }) => {
      const Item = await defineItem(sequelize);
      for (const payload of PAYLOADS) {
        await expect(
          Item.findAll({ attributes: ['code'], group: [{ position: payload as never }] }),
        ).rejects.toThrow('Invalid group item');
      }
    }));
});

describe('the new operators accept no free-form text', () => {
  it('rejects every payload as an operator, unary form included', () => {
    for (const payload of PAYLOADS) {
      expect(() => operation(payload as never, col('code'))).toThrow('Invalid operator');
    }
  });
});
