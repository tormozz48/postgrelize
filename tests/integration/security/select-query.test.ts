import { describe, expect, it } from 'vitest';
import { DataTypes, Op } from '../../../src/index.ts';
import { PAYLOADS, withCanary } from '../../support/injection.ts';

describe('queryGenerator.selectQuery inputs', () => {
  it('writes option values as literals and keeps the table name out of the SQL', () =>
    withCanary(async ({ sequelize }) => {
      const Item = sequelize.define('Item', { code: DataTypes.TEXT });
      await sequelize.sync();
      const { queryGenerator } = sequelize.getQueryInterface();
      for (const payload of PAYLOADS) {
        await Item.destroy({ where: {} });
        await Item.create({ code: payload });
        const sql = queryGenerator.selectQuery(
          payload,
          { attributes: ['code'], where: { code: { [Op.in]: [payload] } } },
          Item,
        );
        expect(await sequelize.query(sql, { type: 'SELECT' })).toEqual([{ code: payload }]);
      }
    }));
});
