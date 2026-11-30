import { afterEach, describe, expect, it } from 'vitest';
import {
  DataTypes,
  DatabaseError,
  Op,
  Sequelize,
  cast,
  col,
  exists,
  fn,
  jsonbObjectAgg,
  literal,
  notExists,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
  type Model,
} from '../../src/index.ts';
import { testDatabaseUrl } from '../support/db-url.ts';
import { withSchema } from '../support/with-schema.ts';

interface Task extends Model<InferAttributes<Task>, InferCreationAttributes<Task>> {
  id: CreationOptional<number>;
  type: string;
  metadata: Record<string, number>;
  forms: CreationOptional<number>;
  updatedAt: CreationOptional<Date>;
}

interface Form extends Model<InferAttributes<Form>, InferCreationAttributes<Form>> {
  id: CreationOptional<number>;
  taskId: number;
  type: string;
  filingInput: object | null;
}

const sorted = (list: readonly number[]): number[] => list.toSorted((a, b) => a - b);

const opened: Sequelize[] = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((sequelize) => sequelize.close()));
});

const setup = async (schema: string) => {
  const statements: string[] = [];
  const sequelize = new Sequelize(testDatabaseUrl(), {
    logging: (sql) => statements.push(sql),
    dialectOptions: { options: `-c search_path=${schema}` },
  });
  opened.push(sequelize);
  const Task = sequelize.define<Task>(
    'Task',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      type: DataTypes.TEXT,
      metadata: DataTypes.JSONB,
      forms: { type: DataTypes.INTEGER, field: 'form_count', defaultValue: 0 },
      updatedAt: DataTypes.DATE,
    },
    { tableName: 'tasks', createdAt: false },
  );
  const Form = sequelize.define<Form>(
    'Form',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      taskId: DataTypes.INTEGER,
      type: DataTypes.TEXT,
      filingInput: DataTypes.JSONB,
    },
    { tableName: 'filingForms', timestamps: false },
  );
  await sequelize.sync();
  await Task.bulkCreate([
    { type: 'filing', metadata: { a: 1, b: 2, c: 3 } },
    { type: 'filing', metadata: { x: 1 } },
    { type: 'filing', metadata: { a: 1 } },
    { type: 'other', metadata: { c: 3 } },
    { type: 'filing', metadata: { c: 3 } },
    { type: 'filing', metadata: { c: 3 } },
  ]);
  await Form.bulkCreate(
    [1, 2, 3, 4, 5].map((taskId) => ({
      taskId,
      type: 'record',
      filingInput: taskId === 5 ? null : { ok: true },
    })),
  );
  return { sequelize, Task, Form, statements };
};

type Context = Awaited<ReturnType<typeof setup>>;

const withData = <T>(run: (context: Context) => Promise<T>): Promise<T> =>
  withSchema(async ({ schema }) => run(await setup(schema)));

const rows = ({ Task }: Context) =>
  Task.findAll({ attributes: ['id', 'metadata', 'forms'], order: ['id'], raw: true });

const formCount = ({ Form }: Context) =>
  Form.subquery({ attributes: [[fn('count', col('*')), 'n']], where: { taskId: col('t.id') } });

describe('Model.update with a correlated subquery', () => {
  it('matches the raw statement', () =>
    withData(async (context) => {
      const { sequelize, Task, Form } = context;
      const keptKeys = ['a', 'b'];
      const ids = [1, 2, 3, 4, 5, 6];
      const replacements = { keptKeys, ids, taskType: 'filing', recordType: 'record' };

      const transaction = await sequelize.transaction();
      const [returned] = await sequelize.query(
        `UPDATE "tasks" t
         SET "metadata" = (
           SELECT COALESCE(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
           FROM jsonb_each(t."metadata") e
           WHERE e.key IN (:keptKeys)
         )
         WHERE t."id" IN (:ids)
           AND t."type" = :taskType
           AND EXISTS (SELECT 1 FROM jsonb_object_keys(t."metadata") k WHERE k NOT IN (:keptKeys))
           AND EXISTS (
             SELECT 1 FROM "filingForms" f
             WHERE f."taskId" = t."id" AND f."type" = :recordType AND f."filingInput" IS NOT NULL
           )
         RETURNING t."id"`,
        { replacements, transaction },
      );
      const expected = await Task.findAll({
        attributes: ['id', 'metadata', 'forms'],
        order: ['id'],
        raw: true,
        transaction,
      });
      await transaction.rollback();

      const kept = sequelize.subquery({
        from: {
          e: { function: 'jsonb_each', args: [col('t.metadata')], columns: ['key', 'value'] },
        },
        attributes: [
          fn('coalesce', jsonbObjectAgg(col('e.key'), col('e.value')), cast('{}', 'jsonb')),
        ],
        where: { '$e.key$': { [Op.in]: keptKeys } },
      });
      const dropped = sequelize.subquery({
        from: { k: { function: 'jsonb_object_keys', args: [col('t.metadata')], columns: ['k'] } },
        attributes: [literal('1')],
        where: { k: { [Op.notIn]: keptKeys } },
      });
      const filed = Form.subquery({
        as: 'f',
        attributes: ['id'],
        where: { taskId: col('t.id'), type: 'record', filingInput: { [Op.ne]: null } },
      });
      const [count, updated] = await Task.update(
        { metadata: kept },
        {
          as: 't',
          where: {
            id: { [Op.in]: ids },
            type: 'filing',
            [Op.and]: [exists(dropped), exists(filed)],
          },
          returning: true,
          silent: true,
          hooks: false,
        },
      );

      expect(count).toBe(2);
      expect(sorted(updated.map((task) => task.id))).toEqual(
        sorted((returned as { id: number }[]).map((row) => row.id)),
      );
      expect(await rows(context)).toEqual(expected);
      expect((await Task.findByPk(2))?.metadata).toEqual({});
    }));

  it('mixes plain values and subqueries with bound values, in parameter order', () =>
    withData(async (context) => {
      const { Task, Form, statements } = context;
      const typed = Form.subquery({
        attributes: ['type'],
        where: { taskId: col('t.id'), type: 'record' },
        limit: 1,
      });
      await Task.update(
        { type: typed, metadata: { z: 9 }, forms: formCount(context) },
        { as: 't', where: { id: 1 } },
      );
      expect(statements.at(-1)).toContain('UPDATE "tasks" AS "t" SET "type" = (SELECT');
      expect((await rows(context))[0]).toEqual({ id: 1, metadata: { z: 9 }, forms: 1 });
      expect((await Task.findByPk(1))?.type).toBe('record');
    }));

  it('takes fn() over a correlated subquery, coalesce(subquery, 0)', () =>
    withData(async (context) => {
      const { Task, Form, statements } = context;
      const forms = Form.subquery({
        attributes: [[fn('max', col('id')), 'n']],
        where: { taskId: col('t.id'), filingInput: { [Op.ne]: null } },
      });
      await Task.update(
        { forms: fn('coalesce', forms, 0) },
        { as: 't', where: { id: { [Op.in]: [1, 5] } }, hooks: false, silent: true },
      );
      expect(statements.at(-1)).toBe(
        'Executing (default): UPDATE "tasks" AS "t" SET "form_count" = coalesce((SELECT max("id") AS "n"' +
          ' FROM "filingForms" AS "Form" WHERE ("Form"."taskId" = "t"."id" AND "Form"."filingInput" IS NOT NULL)), $1)' +
          ' WHERE "t"."id" IN ($2, $3)',
      );
      expect((await rows(context)).map((row) => row.forms)).toEqual([1, 0, 0, 0, 0, 0]);
    }));

  it('takes an uncorrelated subquery without as', () =>
    withData(async (context) => {
      const { Task } = context;
      const source = Task.subquery({ attributes: ['metadata'], where: { id: 2 } });
      await expect(Task.update({ metadata: source }, { where: { id: 1 } })).resolves.toEqual([1]);
      expect((await Task.findByPk(1))?.metadata).toEqual({ x: 1 });
    }));

  it('leaves the column and row count of the subquery to PostgreSQL', () =>
    withData(async ({ Task }) => {
      const update = (attributes: string[], id: number | number[]) =>
        Task.update({ forms: Task.subquery({ attributes, where: { id } }) }, { where: { id: 1 } });
      await expect(update(['id', 'forms'], 1)).rejects.toThrow('only one column');
      await expect(update(['id'], [1, 2])).rejects.toThrow(DatabaseError);
    }));

  it('stores NULL when a scalar subquery finds no row', () =>
    withData(async ({ Task }) => {
      const none = Task.subquery({ attributes: ['type'], where: { id: -1 } });
      await Task.update({ type: none }, { where: { id: 1 } });
      expect((await Task.findByPk(1))?.type).toBeNull();
    }));
});

describe('as of Model.update', () => {
  it('lets where name the target with col() and notExists()', () =>
    withData(async ({ Task, Form }) => {
      const form = Form.subquery({ attributes: ['id'], where: { taskId: col('Task.id') } });
      const [count, updated] = await Task.update(
        { type: 'unfiled' },
        { as: 'Task', where: notExists(form), returning: true },
      );
      expect(count).toBe(1);
      expect(updated[0]?.id).toBe(6);
    }));

  it('replaces the model name with from, and maps returned columns', () =>
    withData(async (context) => {
      const { Task, Form, statements } = context;
      const [, updated] = await Task.update(
        { forms: col('f.id'), type: formCount(context) },
        {
          as: 't',
          from: { f: Form },
          where: { '$f.taskId$': col('t.id'), id: 3 },
          returning: true,
        },
      );
      expect(statements.at(-1)).toContain('UPDATE "tasks" AS "t"');
      expect(statements.at(-1)).toContain('"t"."form_count" AS "forms"');
      expect(updated.map((task) => [task.id, task.forms, task.type])).toEqual([[3, 3, '1']]);
    }));

  it('is rejected with individualHooks', () =>
    withData(async ({ Task }) => {
      await expect(
        Task.update({ type: 'x' }, { as: 't', where: { id: 1 }, individualHooks: true }),
      ).rejects.toThrow('update: individualHooks cannot be combined with as');
    }));
});
