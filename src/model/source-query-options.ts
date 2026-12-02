import type { WithOption } from './cte-builder.ts';
import type { JoinSources } from './join-source-builder.ts';
import type { Order } from './select-options.ts';
import type { JoinsOption } from './source-options.ts';
import type { SqlExpression } from '../expressions/expression.ts';
import type { WhereOptions } from './where-options.ts';
import type { GroupPosition } from '../where/where-support.ts';

type GroupItem = string | SqlExpression | GroupPosition;

/**
 * A SELECT over sources instead of a model, for {@link Sequelize.select} and
 * {@link Sequelize.subquery}. Column names are written as in the database, usually
 * `'alias.column'`. PostgreSQL extension.
 *
 * @postgrelize
 * @example
 * ```ts
 * const options: SourceQueryOptions = {
 *   from: { ids: { function: 'unnest', args: [cast([1, 2], 'integer[]')], columns: ['id'] } },
 *   attributes: ['ids.id'],
 *   order: [[col('ids.id'), 'ASC']],
 * };
 * ```
 */
export type SourceQueryOptions = Readonly<{
  /**
   * Sources by alias: the first is the main source, the others are comma-joined. Without it the
   * statement has no `FROM` (`SELECT 1`, a constant row); `joins` then needs a `from`.
   */
  from?: JoinSources;
  /** Joined sources; see {@link JoinOptions}. */
  joins?: JoinsOption;
  /**
   * Selected columns: `'alias.column'`, `'alias.*'`, expressions or `[column or expression, name]`.
   * @defaultValue every column
   */
  attributes?: readonly (string | SqlExpression | readonly [string | SqlExpression, string])[];
  /** Condition. A column of a source is a `'$alias.column$'` key or `where(col('alias.column'), …)`; a bare `'a.b'` key is a JSON path, as in finders. */
  where?: WhereOptions;
  /** `GROUP BY` columns, expressions or `{ position }` items (`GROUP BY 1`). */
  group?: GroupItem | readonly GroupItem[];
  /** `HAVING` condition. */
  having?: WhereOptions;
  /** `ORDER BY`, as in finders. */
  order?: Order;
  /** Maximum number of rows. */
  limit?: number | null;
  /** Rows skipped. */
  offset?: number | null;
  /**
   * `SELECT DISTINCT`.
   * @defaultValue false
   */
  distinct?: boolean;
  /** Common table expressions (`WITH`). */
  with?: WithOption;
}>;
