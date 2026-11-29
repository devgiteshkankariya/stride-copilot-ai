const { pool } = require('../config/db');

const CREATE_VECTOR_EXTENSION_SQL = 'CREATE EXTENSION IF NOT EXISTS vector;';
const CHECK_VECTOR_EXTENSION_SQL =
  "SELECT extname, extversion FROM pg_extension WHERE extname = 'vector';";

const CREATE_PRODUCTS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS products (
    id SERIAL PRIMARY KEY,
    sku VARCHAR(50) UNIQUE NOT NULL,
    name VARCHAR(150) NOT NULL,
    brand VARCHAR(80) NOT NULL,
    category VARCHAR(50) NOT NULL,
    price_inr INTEGER NOT NULL,
    stock_quantity INTEGER NOT NULL DEFAULT 0,
    available_sizes INTEGER[] NOT NULL,
    weight_grams INTEGER NOT NULL,
    colorway VARCHAR(80) NOT NULL,
    release_date DATE NOT NULL,
    description TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_products_price_inr ON products (price_inr);
  CREATE INDEX IF NOT EXISTS idx_products_category ON products (category);
  CREATE INDEX IF NOT EXISTS idx_products_weight_grams ON products (weight_grams);
  CREATE INDEX IF NOT EXISTS idx_products_release_date ON products (release_date);
`;

const CREATE_POLICY_CHUNKS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS policy_chunks (
    id SERIAL PRIMARY KEY,
    source_file VARCHAR(150),
    content TEXT NOT NULL,
    metadata JSONB,
    search_vector tsvector,
    embedding vector(768)
  );

  CREATE INDEX IF NOT EXISTS idx_policy_chunks_embedding_hnsw
    ON policy_chunks USING hnsw (embedding vector_cosine_ops);

  CREATE INDEX IF NOT EXISTS idx_policy_chunks_search_vector_gin
    ON policy_chunks USING gin (search_vector);
`;

/**
 * Initialize PostgreSQL extensions, tables, and indexes for stride-copilot-ai.
 * @returns {Promise<void>}
 */
async function initDb() {
  const client = await pool.connect();
  try {
    console.log('Connected to PostgreSQL. Initializing schema...');

    await client.query(CREATE_VECTOR_EXTENSION_SQL);
    const extResult = await client.query(CHECK_VECTOR_EXTENSION_SQL);

    if (extResult.rows.length === 0) {
      throw new Error('pgvector extension could not be enabled or verified.');
    }

    const { extname, extversion } = extResult.rows[0];
    console.log(`Active extension verified -> extname: ${extname}, extversion: ${extversion}`);

    await client.query('BEGIN');
    await client.query(CREATE_PRODUCTS_TABLE_SQL);
    await client.query(CREATE_POLICY_CHUNKS_TABLE_SQL);
    await client.query('COMMIT');

    console.log('Tables and indexes verified/created: products, policy_chunks.');
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      // Ignore rollback errors if no transaction is active.
    }
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  initDb()
    .then(() => {
      console.log('Database initialization completed successfully.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Database initialization failed:', err.message);
      process.exit(1);
    });
}

module.exports = { initDb };

