import { SqlAst, type FromItem, type SetItem, type UpdateNode } from '../sql/ast.ts';
import type { AttributeColumns } from './attribute-columns.ts';
import type { ModelDefinition } from './model-definition.ts';

const ast = new SqlAst();

/** Options of {@link UpdateQueryBuilder.build}. */
export type UpdateBuildOptions = Readonly<{
  /** Return all stored columns. */
  returning?: boolean;
  /** Lists at least this long compile to `= ANY($n)`. */
  inAsAnyThreshold?: number;
  /** Extra relations (`UPDATE ... FROM`); the table is then aliased with the model name. */
  from?: readonly FromItem[];
  /** Alias of the updated table, instead of the default. */
  as?: string | undefined;
}>;

/** Builds UPDATE statements and the SET items of `increment` / `decrement`. */
export class UpdateQueryBuilder {
  readonly #columns: AttributeColumns;

  /**
   * @param columns - Attribute to column mapping.
   */
  constructor(columns: AttributeColumns) {
    this.#columns = columns;
  }

  /**
   * Builds an UPDATE.
   *
   * @param definition - Model definition.
   * @param set - SET items.
   * @param where - Condition.
   * @param options - RETURNING, `= ANY` threshold, FROM relations.
   * @returns UPDATE node.
   */
  build(
    definition: ModelDefinition,
    set: readonly SetItem[],
    where: unknown,
    options: UpdateBuildOptions = {},
  ): UpdateNode {
    const alias = this.alias(definition, options);
    const ctx = this.#columns.whereCompiler(definition, alias, options.inAsAnyThreshold);
    const condition = this.#columns.where(where, ctx);
    return {
      kind: 'update',
      table: this.#columns.table(definition, alias),
      set,
      ...(options.from === undefined || options.from.length === 0 ? {} : { from: options.from }),
      ...(condition === undefined ? {} : { where: condition }),
      ...this.#returning(definition, alias, options.returning),
    };
  }

  /**
   * Alias of the updated table: `as`, else the model name when there are FROM relations.
   *
   * @param definition - Model definition.
   * @param options - `as` and FROM relations.
   * @returns Alias, or `undefined` for an unaliased table.
   */
  alias(
    definition: ModelDefinition,
    { as, from }: Pick<UpdateBuildOptions, 'as' | 'from'>,
  ): string | undefined {
    return as ?? (from === undefined || from.length === 0 ? undefined : definition.name);
  }

  /**
   * SET items `field = field + by` (or `- by`) for increment / decrement.
   *
   * @param definition - Model definition.
   * @param by - Amount per attribute.
   * @param sign - `1` to increment, `-1` to decrement.
   * @returns SET items.
   */
  increment(
    definition: ModelDefinition,
    by: Readonly<Record<string, number>>,
    sign: 1 | -1,
  ): readonly SetItem[] {
    return Object.entries(by).map(([name, amount]) => {
      const field = definition.attributes.get(name)?.field ?? name;
      return {
        column: field,
        value: ast.binary(sign === 1 ? '+' : '-', ast.ident(field), ast.param(amount)),
      };
    });
  }

  #returning(
    definition: ModelDefinition,
    alias: string | undefined,
    returning: boolean | undefined,
  ): Pick<UpdateNode, 'returning'> {
    return returning === true ? { returning: this.#columns.returningAll(definition, alias) } : {};
  }
}
