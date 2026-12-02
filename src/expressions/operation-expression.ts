import { SqlExpression, type SqlExpressionVisitor } from './expression.ts';

/**
 * Operators of {@link operation}: text / array / `tsvector` / `tsquery` concatenation, addition,
 * subtraction (also the unary minus), multiplication and division. PostgreSQL extension.
 *
 * @postgrelize
 * @example
 * ```ts
 * const operator: OperationOperator = '||';
 * ```
 */
export type OperationOperator = '||' | '+' | '-' | '*' | '/';

/** Constant operand of {@link operation}, written into the SQL as an escaped literal. */
export type OperationConstant = string | number | bigint;

const OPERATORS: ReadonlySet<string> = new Set<OperationOperator>(['||', '+', '-', '*', '/']);

/**
 * Infix operator applied left to right over two or more operands, rendered in parentheses:
 * `(a || ' ' || b)`. Constant operands are written into the SQL as escaped literals. Created by
 * {@link operation}. PostgreSQL extension.
 *
 * @postgrelize
 * @example
 * ```ts
 * const name: Operation<string> = operation<string>('||', col('firstName'), ' ', col('lastName'));
 * ```
 */
export class Operation<T = unknown> extends SqlExpression {
  /** @internal */
  static override readonly kind = 'Operation';
  /** Type of the result; exists only for the compiler, never set at run time. */
  declare readonly resultType?: T;
  /** Infix operator. */
  readonly operator: OperationOperator;
  /** Expressions and constants, in order. */
  readonly operands: readonly (SqlExpression | OperationConstant)[];

  /**
   * @param operator - Infix operator from the allowlist.
   * @param operands - Two or more expressions or constants.
   */
  constructor(
    operator: OperationOperator,
    operands: readonly (SqlExpression | OperationConstant)[],
  ) {
    super();
    if (!OPERATORS.has(operator)) {
      throw new Error(`Invalid operator: ${String(operator)}`);
    }
    // a single operand is the unary minus
    const least = operator === '-' ? 1 : 2;
    if (!Array.isArray(operands) || operands.length < least) {
      throw new Error(
        `Operator ${operator} needs at least ${least === 1 ? 'one operand' : 'two operands'}`,
      );
    }
    operands.forEach((operand) => Operation.#check(operand));
    this.operator = operator;
    this.operands = [...operands];
    Object.freeze(this);
  }

  // Anything else (null, objects, arrays) has no single literal form that keeps an index match.
  static #check(operand: unknown): void {
    const valid =
      operand instanceof SqlExpression ||
      typeof operand === 'string' ||
      typeof operand === 'bigint' ||
      (typeof operand === 'number' && Number.isFinite(operand));
    if (!valid) {
      throw new Error(`Invalid operand: ${String(operand)}; use an expression or a constant`);
    }
  }

  /** @internal */
  accept<R>(visitor: SqlExpressionVisitor<R>): R {
    return visitor.visitOperation(this);
  }
}

/**
 * Applies an infix operator left to right: `operation('||', a, ' ', b)` is `(a || ' ' || b)`. The
 * operator comes from a fixed list (`||`, `+`, `-`). Strings and numbers are constants written into
 * the SQL as escaped literals, never attribute names: name columns with `col()`. `-` with a single
 * operand is the unary minus: `operation('-', col('amount'))` is `(- "amount")`. Literal constants
 * keep the expression equal to the one of an expression index, so PostgreSQL can use the index
 * (`to_tsvector('english', ...)`, `gin_trgm_ops`). The whole expression is parenthesized, and so is
 * a nested `operation()`; redundant parentheses do not stop an index match. Usable wherever an
 * expression is: `attributes`, `where(...)`, `order`, `fn()`, `caseWhen`, `Model.update` values.
 * PostgreSQL extension.
 *
 * @postgrelize
 * @param operator - `||` (text, array, `tsvector` and `tsquery` concatenation), `+`, `-`, `*` or `/`.
 * @param operands - Two or more expressions (`col()`, `fn()`, subqueries, aggregates) or constants; one
 *   for the unary minus.
 * @returns Expression; `T` is the result type you expect.
 * @throws Error for another operator, fewer operands than needed, or an operand that is neither an
 *   expression nor a string, finite number or bigint.
 * @example
 * ```ts
 * const document = fn(
 *   'to_tsvector',
 *   'english',
 *   operation('||', fn('coalesce', col('title'), ''), ' ', fn('coalesce', col('body'), '')),
 * );
 * await Post.findAll({ where: where(document, Op.match, fn('plainto_tsquery', 'english', 'cats')) });
 * await Invoice.findAll({
 *   attributes: [[operation<number>('+', fn('sum', col('net')), fn('sum', col('tax'))), 'gross']],
 * });
 * await Invoice.findAll({ order: [[operation('-', col('amount')), 'ASC']] });
 * const fee = operation<number>(
 *   '-',
 *   fn('abs', col('amount')),
 *   fn('least', col('cap'), operation('*', fn('abs', col('amount')), 0.1)),
 * );
 * ```
 */
export const operation = <T = unknown>(
  operator: OperationOperator,
  ...operands: readonly (SqlExpression | OperationConstant)[]
): Operation<T> => new Operation<T>(operator, operands);
