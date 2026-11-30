import { DataTypes, col, vectorDistance, type Sequelize } from 'postgrelize';

export const run = async (sequelize: Sequelize): Promise<void> => {
  const [available] = (await sequelize.query(
    "SELECT 1 FROM pg_available_extensions WHERE name = 'vector'",
  )) as [unknown[], unknown];
  if (available.length === 0) {
    return;
  }
  await sequelize.query('CREATE EXTENSION IF NOT EXISTS vector');

  // #region vector-distance
  // the vector column and its index are created in a migration
  await sequelize.query('CREATE TABLE "chunks" ("id" serial PRIMARY KEY, "embedding" vector(3))');
  await sequelize.query(
    'CREATE INDEX "chunks_embedding" ON "chunks" USING hnsw ("embedding" vector_cosine_ops)',
  );
  const Chunk = sequelize.define(
    'Chunk',
    { embedding: DataTypes.TEXT }, // read back as the text form '[1,0,0]'
    { tableName: 'chunks', timestamps: false },
  );
  await sequelize.query(
    `INSERT INTO "chunks" ("embedding") VALUES ('[1,0,0]'), ('[0,1,0]'), ('[0.8,0.2,0]')`,
  );

  const queryVector = [1, 0.1, 0];
  // ORDER BY "embedding" <=> CAST($1 AS vector) ASC LIMIT 2
  const nearest = await Chunk.findAll({
    attributes: ['id', [vectorDistance(col('embedding'), queryVector, 'cosine'), 'distance']],
    order: [[vectorDistance(col('embedding'), queryVector, 'cosine'), 'ASC']],
    limit: 2,
    raw: true,
  });
  // #endregion vector-distance

  const ids = (nearest as unknown as { id: number }[]).map((row) => row.id);
  if (JSON.stringify(ids) !== '[1,3]') {
    throw new Error(`unexpected nearest rows: ${JSON.stringify(nearest)}`);
  }
};
