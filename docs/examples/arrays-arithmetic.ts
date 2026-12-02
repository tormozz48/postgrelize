import {
  DataTypes,
  Op,
  arrayAgg,
  arrayElement,
  arrayOf,
  arrayOfQuery,
  caseWhen,
  cast,
  col,
  fn,
  operation,
  where,
  type Sequelize,
} from 'postgrelize';

const expectEqual = (actual: unknown, expected: unknown): void => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Unexpected result: ${JSON.stringify(actual)}`);
  }
};

export const run = async (sequelize: Sequelize): Promise<void> => {
  const Payment = sequelize.define(
    'Payment',
    {
      owner: DataTypes.TEXT,
      reviewer: DataTypes.TEXT,
      amount: DataTypes.DOUBLE,
      cap: DataTypes.DOUBLE,
      rate: DataTypes.DOUBLE,
      label: DataTypes.TEXT,
      paidAt: DataTypes.DATE,
    },
    { timestamps: false },
  );
  await Payment.sync();
  await Payment.bulkCreate([
    { owner: 'a@x.io', reviewer: 'b@x.io', amount: -50, cap: 3, rate: 0.1, label: 'low' },
    { owner: 'a@x.io', reviewer: 'c@x.io', amount: 200, cap: 30, rate: 0.1, label: 'high' },
    { owner: 'd@x.io', reviewer: 'b@x.io', amount: 10, cap: 5, rate: 0.5, label: 'low' },
  ]);

  // #region arithmetic
  // ABS(amount) - LEAST(cap, ABS(amount) * rate), newest debt first through the unary minus
  const net = operation<number>(
    '-',
    fn('abs', col('amount')),
    fn('least', col('cap'), operation('*', fn('abs', col('amount')), col('rate'))),
  );
  const debts = await Payment.findAll({
    attributes: [
      'id',
      [net, 'net'],
      [operation('+', col('paidAt'), cast('1 day', 'interval')), 'due'],
    ],
    order: [[operation('-', col('amount')), 'ASC']],
    raw: true,
  });
  // #endregion arithmetic
  expectEqual(
    debts.map((row) => (row as unknown as { id: number; net: number }).net),
    [180, 5, 47],
  );

  // #region array-element
  // (array_agg(amount ORDER BY amount DESC))[1]: the largest amount per label
  const largest = arrayElement(arrayAgg<number>('amount', { orderBy: [['amount', 'DESC']] }), 1);
  const perLabel = await Payment.findAll({
    attributes: ['label', [largest, 'largest']],
    group: ['label'],
    order: ['label'],
    raw: true,
  });
  // #endregion array-element
  expectEqual(perLabel, [
    { label: 'high', largest: 200 },
    { label: 'low', largest: 10 },
  ]);

  // #region array-constructor
  // unnest(ARRAY[owner, reviewer]) and ARRAY(SELECT ...)
  const people = await sequelize.select<{ email: string }>({
    from: {
      p: 'Payments',
      e: {
        function: 'unnest',
        args: [arrayOf<string>(col('p.owner'), col('p.reviewer'))],
        columns: ['email'],
      },
    },
    attributes: ['e.email'],
    group: ['e.email'],
    order: [[col('e.email'), 'ASC']],
  });
  const reviewers = arrayOfQuery<string>(
    sequelize.subquery({
      from: { r: 'Payments' },
      attributes: ['r.reviewer'],
      where: { '$r.owner$': col('Payment.owner') },
      group: ['r.reviewer'],
      order: [[col('r.reviewer'), 'ASC']],
    }),
  );
  const byOwner = await Payment.findAll({
    attributes: ['owner', [reviewers, 'reviewers']],
    group: ['owner'],
    order: ['owner'],
    raw: true,
  });
  // #endregion array-constructor
  expectEqual(
    people.map((row) => row.email),
    ['a@x.io', 'b@x.io', 'c@x.io', 'd@x.io'],
  );
  expectEqual(byOwner, [
    { owner: 'a@x.io', reviewers: ['b@x.io', 'c@x.io'] },
    { owner: 'd@x.io', reviewers: ['b@x.io'] },
  ]);

  // #region update-case
  await Payment.update(
    {
      label: caseWhen()
        .when({ amount: { [Op.gt]: 100 } }, 'big')
        .else(col('label')),
    },
    { where: {} },
  );
  // #endregion update-case
  expectEqual(
    (await Payment.findAll({ attributes: ['label'], order: ['id'], raw: true })).map(
      (row) => (row as unknown as { label: string }).label,
    ),
    ['low', 'big', 'low'],
  );

  // #region group-position
  // the expression keeps its bound parameter once: GROUP BY 1 names the first select-list item
  const buckets = await Payment.findAll({
    attributes: [
      [fn('greatest', col('cap'), 4), 'bucket'],
      [fn('count', col('*')), 'n'],
    ],
    group: [{ position: 1 }],
    order: [[col('bucket'), 'ASC']],
    raw: true,
  });
  // #endregion group-position
  expectEqual(buckets, [
    { bucket: 4, n: '1' },
    { bucket: 5, n: '1' },
    { bucket: 30, n: '1' },
  ]);

  // #region no-from
  // a SELECT without FROM: a constant row
  const [constant] = await sequelize.select<{ answer: number }>({
    attributes: [[operation('*', 6, 7), 'answer']],
  });
  // #endregion no-from
  expectEqual(constant, { answer: 42 });

  // #region quoted-function
  await sequelize.query(
    `CREATE FUNCTION "isLowLabel"(label text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT label = 'low' $$`,
  );
  const low = await Payment.count({ where: where(fn('"isLowLabel"', col('label')), true) });
  // #endregion quoted-function
  expectEqual(low, 2);
  await sequelize.query('DROP FUNCTION "isLowLabel"(text)');
};
