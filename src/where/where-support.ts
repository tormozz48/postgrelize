import { SqlLiteral } from '../ddl/sql-literal.ts';
import { SqlExpression } from '../expressions/methods.ts';
import { SqlAst, type ExprNode } from '../sql/ast.ts';

/** Attribute facts the where compiler needs; supplied by the model layer. */
export type AttributeRef = Readonly<{
  field: string;
  isJson?: boolean;
  castType?: string;
  serialize?: (value: unknown) => unknown;
  /** Type check of the `typeValidation` option; throws for a value that does not fit. */
  check?: (value: unknown) => void;
}>;

/** Attribute resolver and options injected into a `WhereCompiler`. */
export type WhereContext = Readonly<{
  tableAlias?: string;
  resolve: (attribute: string) => AttributeRef | undefined;
  inAsAnyThreshold?: number;
  /** Attribute a bare number or bigint `where` filters, like v6's primary key shorthand (default `id`). */
  primaryKey?: string;
  /** Allows `excluded()` (only inside `ON CONFLICT DO UPDATE`). */
  allowExcluded?: boolean;
}>;

/** JSON(B) column and the key path read from it. */
export type JsonAccess = Readonly<{ base: ExprNode; path: readonly string[] }>;

/** Left-hand side of a condition: the AST node plus the attribute or JSON path it came from. */
export type Operand = Readonly<{ node: ExprNode; ref?: AttributeRef; json?: JsonAccess }>;

/** Plain conditions object of a `where` value. */
export type Conditions = Readonly<Record<string | symbol, unknown>>;

/** Where context plus value conversion (implemented by `WhereCompiler`). */
export type ExprConverter = Readonly<{
  context: WhereContext;
  toExpr(value: unknown, ref?: AttributeRef): ExprNode;
}>;

const ast = new SqlAst();

const literals = new SqlLiteral();

/** `group` item naming a select-list item by its 1-based position (`GROUP BY 1`). */
export type GroupPosition = Readonly<{
  /** 1-based position of an item of the select list. */
  position: number;
}>;

/**
 * `GROUP BY` ordinal of a `{ position }` item, or `undefined` for any other item.
 *
 * @throws Error when the position is not a positive safe integer, or the object has other keys.
 */
export const groupPosition = (item: unknown): ExprNode | undefined => {
  if (
    typeof item !== 'object' ||
    item === null ||
    item instanceof SqlExpression ||
    Array.isArray(item)
  ) {
    return undefined;
  }
  const { position } = item as { position?: unknown };
  if (
    Reflect.ownKeys(item).length !== 1 ||
    !Number.isSafeInteger(position) ||
    (position as number) < 1
  ) {
    throw new Error(`Invalid group item: use { position: n } with a positive integer`);
  }
  return ast.raw(String(position));
};

/** A value written into the SQL text as an escaped literal, like v6 `escape()`. */
export const inlineLiteral = (value: unknown): ExprNode => ast.raw(literals.escape(value));

/** True for a plain conditions object (not an array, date, buffer or expression). */
export const isPlainObject = (value: unknown): value is Conditions =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof Date) &&
  !Buffer.isBuffer(value) &&
  !(value instanceof SqlExpression);

/** String and symbol keys of an object. */
export const ownKeys = (value: object): readonly (string | symbol)[] => Reflect.ownKeys(value);

/** True for an `Op.*` key. */
export const isOpKey = (key: string | symbol): key is symbol => typeof key === 'symbol';

/** True when a conditions object has at least one `Op.*` key. */
export const hasOpKeys = (value: Conditions): boolean => ownKeys(value).some(isOpKey);

/** Dot-separated column path (or `*`) as an AST node. */
export const columnPath = (path: string): ExprNode =>
  path === '*' ? { kind: 'star' } : ast.ident(...path.split('.'));

// v6 `quoteIdentifiers`: all parts but the last name the include alias (`user->agent`), not separate identifiers.
/** Column path of `col()`: `a.b.c` addresses column `c` of the include alias `a->b`. */
export const nestedColumnPath = (path: string): ExprNode => {
  const parts = path.split('.');
  return parts.length > 2
    ? ast.ident(parts.slice(0, -1).join('->'), parts.at(-1) ?? '')
    : columnPath(path);
};

/** Applies the attribute serializer, when there is one. */
export const serializeWith = (ref: AttributeRef | undefined, value: unknown): unknown => {
  ref?.check?.(value);
  return ref?.serialize === undefined ? value : ref.serialize(value);
};

// The path is bound as a text[] parameter, so keys with `,`, `"` or a backslash need no escaping.
/** Text value at the path of a JSON column (`#>>`). */
export const jsonOperand = (json: JsonAccess): Operand => ({
  node: ast.binary('#>>', json.base, ast.param(json.path)),
  json,
});

/** jsonb value at the path of a JSON operand (`#>`), for jsonb operators. */
export const jsonbAt = (json: JsonAccess): ExprNode =>
  ast.binary('#>', json.base, ast.param(json.path));

/** Wraps an operand in a cast when a type is given. */
export const withCast = (operand: Operand, type: string | undefined): Operand =>
  type === undefined ? operand : { node: { kind: 'cast', expr: operand.node, type } };
