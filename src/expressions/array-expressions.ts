import { SqlExpression, type SqlExpressionVisitor } from './expression.ts';
import type { ExpressionResult } from './aggregate-expressions.ts';
import type { Subquery } from './query-expressions.ts';

/** Constant item of {@link arrayOf}, written into the SQL as an escaped literal. */
export type ArrayConstant = string | number | bigint | boolean;

type ElementOf<T> = NonNullable<T> extends readonly (infer E)[] ? E | null : unknown;

/**
 * One element of an array expression, `(array)[index]`. Created by {@link arrayElement}. PostgreSQL
 * extension.
 *
 * @postgrelize
 * @example
 * ```ts
 * const first: ArrayElement<number | null> = arrayElement(arrayAgg<number>('id'), 1);
 * ```
 */
export class ArrayElement<T = unknown> extends SqlExpression {
  /** @internal */
  static override readonly kind = 'ArrayElement';
  /** Type of the result; exists only for the compiler, never set at run time. */
  declare readonly resultType?: T;
  /** Array expression or attribute name. */
  readonly array: unknown;
  /** Subscript (1-based unless the array was built with other bounds). */
  readonly index: number;

  /**
   * @param array - Array expression or attribute name.
   * @param index - Subscript.
   */
  constructor(array: unknown, index: number) {
    super();
    // the subscript is written into the SQL text
    if (!Number.isSafeInteger(index)) {
      throw new Error(`Invalid array subscript: ${String(index)}`);
    }
    this.array = array;
    this.index = index;
    Object.freeze(this);
  }

  /** @internal */
  accept<R>(visitor: SqlExpressionVisitor<R>): R {
    return visitor.visitArrayElement(this);
  }
}

/**
 * Array constructor, `ARRAY[a, b]` or `ARRAY(SELECT ...)`. Created by {@link arrayOf} and
 * {@link arrayOfQuery}. PostgreSQL extension.
 *
 * @postgrelize
 * @example
 * ```ts
 * const pair: ArrayConstructor<string> = arrayOf<string>(col('email'), 'n/a');
 * ```
 */
export class ArrayConstructor<T = unknown> extends SqlExpression {
  /** @internal */
  static override readonly kind = 'ArrayConstructor';
  /** Type of one element; exists only for the compiler, never set at run time. */
  declare readonly resultType?: T[];
  /** Items of `ARRAY[...]`: expressions and constants. Empty for `ARRAY(SELECT ...)`. */
  readonly items: readonly (SqlExpression | ArrayConstant)[];
  /** Subquery of `ARRAY(SELECT ...)`. */
  readonly query: Subquery | undefined;

  /**
   * @param items - Items of `ARRAY[...]`.
   * @param query - Subquery of `ARRAY(SELECT ...)`; excludes `items`.
   */
  constructor(items: readonly (SqlExpression | ArrayConstant)[], query?: Subquery) {
    super();
    if (query === undefined) {
      if (!Array.isArray(items) || items.length === 0) {
        throw new Error('arrayOf() needs at least one item');
      }
      items.forEach((item) => ArrayConstructor.#check(item));
    } else if (!(query instanceof SqlExpression)) {
      throw new Error('arrayOfQuery() needs a subquery');
    }
    this.items = [...items];
    this.query = query;
    Object.freeze(this);
  }

  // Anything else (null, objects, arrays) has no single literal form.
  static #check(item: unknown): void {
    const valid =
      item instanceof SqlExpression ||
      typeof item === 'string' ||
      typeof item === 'bigint' ||
      typeof item === 'boolean' ||
      (typeof item === 'number' && Number.isFinite(item));
    if (!valid) {
      throw new Error(`Invalid array item: ${String(item)}; use an expression or a constant`);
    }
  }

  /** @internal */
  accept<R>(visitor: SqlExpressionVisitor<R>): R {
    return visitor.visitArrayConstructor(this);
  }
}

/**
 * Element `(array)[index]` of an array expression, an aggregate included:
 * `(array_agg(x ORDER BY y))[1]`. The array is always parenthesized. The index is written into the
 * SQL as an integer. An index outside the array gives `NULL`. PostgreSQL extension.
 *
 * @postgrelize
 * @param array - Array expression or attribute name.
 * @param index - Subscript, a safe integer (PostgreSQL arrays start at 1).
 * @returns Expression for `attributes`, `where`, `order` and `fn()` arguments; its type is the
 *   element type of `array`.
 * @throws Error when the index is not a safe integer.
 * @see {@link arraySlice}
 * @example
 * ```ts
 * const latest = arrayElement(arrayAgg<number>('id', { orderBy: [['createdAt', 'DESC']] }), 1);
 * await Post.findAll({ attributes: ['userId', [latest, 'latestId']], group: ['userId'] });
 * ```
 */
export const arrayElement = <E extends string | SqlExpression>(
  array: E,
  index: number,
): ArrayElement<ElementOf<ExpressionResult<E>>> => new ArrayElement(array, index);

/**
 * Array constructor `ARRAY[a, b, ...]`. Items are expressions (`col()`, `fn()`, subqueries) or
 * constants; constants are written into the SQL as escaped literals, never attribute names (name
 * columns with `col()`). Usable as an argument of `fn()` and of a `function` source:
 * `unnest(ARRAY[a, b])`. PostgreSQL extension.
 *
 * @postgrelize
 * @param items - One or more expressions or constants (strings, finite numbers, bigints, booleans).
 * @returns Expression; `T` is the element type you expect.
 * @throws Error without items, or for an item that is neither an expression nor a string, finite
 *   number, bigint or boolean.
 * @see {@link arrayOfQuery}
 * @example
 * ```ts
 * const rows = await sequelize.select<{ email: string }>({
 *   from: { e: { function: 'unnest', args: [arrayOf<string>(col('Task.owner'), col('Task.reviewer'))], columns: ['email'] } },
 * });
 * await Task.findAll({ where: where(col('owner'), Op.eq, fn('any', arrayOf('a@x.io', 'b@x.io'))) });
 * ```
 */
export const arrayOf = <T = unknown>(
  ...items: readonly (SqlExpression | ArrayConstant)[]
): ArrayConstructor<T> => new ArrayConstructor<T>(items);

/**
 * Array constructor `ARRAY(SELECT ...)` over a one-column subquery, for `attributes`, `where` and
 * `fn()` arguments. PostgreSQL extension.
 *
 * @postgrelize
 * @param query - Subquery from `Model.subquery()` or `sequelize.subquery()` returning one column.
 * @returns Expression; `T` is the element type you expect.
 * @throws Error when `query` is not a subquery expression.
 * @see {@link arrayOf}
 * @example
 * ```ts
 * const tags = arrayOfQuery<string>(
 *   Tag.subquery({ attributes: ['name'], where: { postId: col('Post.id') }, order: ['name'] }),
 * );
 * await Post.findAll({ attributes: ['id', [tags, 'tags']] });
 * ```
 */
export const arrayOfQuery = <T = unknown>(query: Subquery): ArrayConstructor<T> =>
  new ArrayConstructor<T>([], query);
