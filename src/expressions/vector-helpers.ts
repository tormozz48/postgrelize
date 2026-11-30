import { Cast } from './call-expressions.ts';
import { Where } from './condition-expressions.ts';
import { SqlExpression } from './expression.ts';

const OPERATORS = {
  l2: '<->',
  cosine: '<=>',
  innerProduct: '<#>',
  l1: '<+>',
} as const;

/**
 * Distance of {@link vectorDistance}: the pgvector operator it renders. `l2` is `<->` (Euclidean),
 * `cosine` is `<=>`, `innerProduct` is `<#>` (the negative inner product) and `l1` is `<+>`
 * (taxicab, pgvector 0.7+). PostgreSQL extension.
 *
 * @postgrelize
 * @example
 * ```ts
 * const metric: VectorMetric = 'cosine';
 * ```
 */
export type VectorMetric = keyof typeof OPERATORS;

const vectorValue = (vector: readonly number[] | string | SqlExpression): unknown => {
  if (vector instanceof SqlExpression) {
    return vector;
  }
  if (Array.isArray(vector)) {
    if (vector.length === 0 || !vector.every((item) => Number.isFinite(item))) {
      throw new Error('A vector must be a non-empty list of finite numbers');
    }
    return new Cast(`[${vector.join(',')}]`, 'vector');
  }
  if (typeof vector !== 'string') {
    throw new Error(`Invalid vector: ${String(vector)}`);
  }
  return new Cast(vector, 'vector');
};

/**
 * pgvector distance `column <-> CAST($1 AS vector)` (or `<=>`, `<#>`, `<+>`). A number list is sent as
 * the text form `[1,2,3]` and a string as it is, both bound as one parameter cast to `vector`. In
 * `order` with a `limit` the comparison keeps an HNSW or IVFFlat index of the same operator class
 * usable. Needs `CREATE EXTENSION vector`. PostgreSQL extension.
 *
 * @postgrelize
 * @param column - Vector expression, e.g. `col('embedding')` or `col('e.value')`.
 * @param vector - Query vector: numbers, its text form `'[1,2,3]'`, or an expression.
 * @param metric - Distance; `l2` when omitted.
 * @returns Expression usable in `order` and `attributes` (smaller is closer).
 * @throws Error for an unknown metric, a column that is not an expression, or an empty or non-finite
 *   number list.
 * @example
 * ```ts
 * const embedding = [0.1, 0.2, 0.3];
 * await Post.findAll({
 *   attributes: ['id', [vectorDistance(col('embedding'), embedding, 'cosine'), 'distance']],
 *   order: [[vectorDistance(col('embedding'), embedding, 'cosine'), 'ASC']],
 *   limit: 10,
 * });
 * ```
 */
export const vectorDistance = (
  column: SqlExpression,
  vector: readonly number[] | string | SqlExpression,
  metric: VectorMetric = 'l2',
): Where => {
  if (!Object.hasOwn(OPERATORS, metric)) {
    throw new Error(`Invalid vector metric: ${String(metric)}`);
  }
  if (!(column instanceof SqlExpression)) {
    throw new Error('vectorDistance() needs an expression such as col() as the column');
  }
  return new Where(column, OPERATORS[metric], vectorValue(vector));
};
