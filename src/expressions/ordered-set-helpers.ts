import { Aggregate } from './aggregate-expressions.ts';
import { Cast } from './call-expressions.ts';
import type { SqlExpression } from './expression.ts';

/**
 * Options of {@link percentileCont}, {@link percentileDisc} and {@link mode}. PostgreSQL extension.
 *
 * @postgrelize
 * @example
 * ```ts
 * const options: OrderedSetOptions = { desc: true };
 * ```
 */
export type OrderedSetOptions = Readonly<{
  /**
   * Sort the `WITHIN GROUP` values in descending order (`ORDER BY expr DESC`).
   *
   * @defaultValue false
   */
  desc?: boolean;
}>;

// `percentile_cont` also takes `double precision[]`, so an untyped parameter would be ambiguous.
const fractionOf = (fraction: number): Cast => {
  if (typeof fraction !== 'number' || !Number.isFinite(fraction)) {
    throw new Error(`Invalid percentile fraction: ${String(fraction)}`);
  }
  return new Cast(fraction, 'double precision');
};

const ordered = (
  name: string,
  args: readonly unknown[],
  orderBy: string | SqlExpression,
  options: OrderedSetOptions = {},
): Aggregate<never> =>
  new Aggregate(name, args, {}, undefined, [options.desc === true ? [orderBy, 'DESC'] : orderBy]);

/**
 * `percentile_cont(fraction) WITHIN GROUP (ORDER BY expr)`: the continuous percentile, interpolated
 * between the sorted values (the median for `0.5`). The fraction is bound as a parameter cast to
 * `double precision`; PostgreSQL rejects one outside 0..1. `null` when no row is aggregated.
 * Composes with {@link filter}, {@link cast} and `group`. PostgreSQL extension.
 *
 * @postgrelize
 * @param fraction - Percentile from 0 to 1.
 * @param orderBy - Attribute name or expression of a numeric or interval type.
 * @param options - `desc` sorts the values in descending order.
 * @returns Aggregate expression for `attributes`, `having` and `order`.
 * @throws Error when the fraction is not a finite number.
 * @example
 * ```ts
 * await Task.findAll({
 *   attributes: ['projectId', [percentileCont(0.5, 'hours'), 'median']],
 *   group: ['projectId'],
 * });
 * ```
 */
export const percentileCont = (
  fraction: number,
  orderBy: string | SqlExpression,
  options?: OrderedSetOptions,
): Aggregate<number | null> => ordered('percentile_cont', [fractionOf(fraction)], orderBy, options);

/**
 * `percentile_disc(fraction) WITHIN GROUP (ORDER BY expr)`: the first sorted value whose position
 * reaches the fraction, so the result is always one of the values. The fraction is bound as a
 * parameter cast to `double precision`. `null` when no row is aggregated. PostgreSQL extension.
 *
 * @postgrelize
 * @param fraction - Percentile from 0 to 1.
 * @param orderBy - Attribute name or expression of any sortable type.
 * @param options - `desc` sorts the values in descending order.
 * @returns Aggregate expression; `T` is the type of the sorted values.
 * @throws Error when the fraction is not a finite number.
 * @example
 * ```ts
 * await Task.findAll({
 *   attributes: ['projectId', [percentileDisc<number>(0.9, 'hours', { desc: true }), 'p90']],
 *   group: ['projectId'],
 * });
 * ```
 */
export const percentileDisc = <T = unknown>(
  fraction: number,
  orderBy: string | SqlExpression,
  options?: OrderedSetOptions,
): Aggregate<T | null> => ordered('percentile_disc', [fractionOf(fraction)], orderBy, options);

/**
 * `mode() WITHIN GROUP (ORDER BY expr)`: the most frequent value; ties go to the first one in the
 * sort order. `null` when no row is aggregated. PostgreSQL extension.
 *
 * @postgrelize
 * @param orderBy - Attribute name or expression.
 * @param options - `desc` sorts in descending order, so ties go to the largest value.
 * @returns Aggregate expression; `T` is the type of the values.
 * @example
 * ```ts
 * await Task.findAll({ attributes: ['projectId', [mode<string>('status'), 'usual']], group: ['projectId'] });
 * ```
 */
export const mode = <T = unknown>(
  orderBy: string | SqlExpression,
  options?: OrderedSetOptions,
): Aggregate<T | null> => ordered('mode', [], orderBy, options);
