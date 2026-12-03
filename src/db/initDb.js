const { Pool } = require('pg');
const { pool, getSslConfig } = require('../config/db');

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
    mrp_inr INTEGER,
    cost_inr INTEGER,
    current_discount_pct NUMERIC(5,2) NOT NULL DEFAULT 0,
    min_margin_pct NUMERIC(5,2) NOT NULL DEFAULT 25.00,
    stock_quantity INTEGER NOT NULL DEFAULT 0,
    units_sold_30d INTEGER NOT NULL DEFAULT 0,
    last_sold_at TIMESTAMP,
    available_sizes INTEGER[] NOT NULL,
    weight_grams INTEGER NOT NULL,
    colorway VARCHAR(80) NOT NULL,
    release_date DATE NOT NULL,
    description TEXT NOT NULL,
    search_vector tsvector,
    embedding vector(768),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  ALTER TABLE products ADD COLUMN IF NOT EXISTS mrp_inr INTEGER;
  ALTER TABLE products ADD COLUMN IF NOT EXISTS cost_inr INTEGER;
  ALTER TABLE products ADD COLUMN IF NOT EXISTS current_discount_pct NUMERIC(5,2) NOT NULL DEFAULT 0;
  ALTER TABLE products ADD COLUMN IF NOT EXISTS min_margin_pct NUMERIC(5,2) NOT NULL DEFAULT 25.00;
  ALTER TABLE products ADD COLUMN IF NOT EXISTS units_sold_30d INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE products ADD COLUMN IF NOT EXISTS last_sold_at TIMESTAMP;
  ALTER TABLE products ADD COLUMN IF NOT EXISTS search_vector tsvector;
  ALTER TABLE products ADD COLUMN IF NOT EXISTS embedding vector(768);

  CREATE INDEX IF NOT EXISTS idx_products_price_inr ON products (price_inr);
  CREATE INDEX IF NOT EXISTS idx_products_category ON products (category);
  CREATE INDEX IF NOT EXISTS idx_products_weight_grams ON products (weight_grams);
  CREATE INDEX IF NOT EXISTS idx_products_release_date ON products (release_date);
  CREATE INDEX IF NOT EXISTS idx_products_units_sold_30d ON products (units_sold_30d);
  CREATE INDEX IF NOT EXISTS idx_products_stock_quantity ON products (stock_quantity);
  CREATE INDEX IF NOT EXISTS idx_products_embedding_hnsw
    ON products USING hnsw (embedding vector_cosine_ops);
  CREATE INDEX IF NOT EXISTS idx_products_search_vector_gin
    ON products USING gin (search_vector);
`;

const CREATE_DISCOUNT_HISTORY_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS discount_history (
    id SERIAL PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    sku VARCHAR(50) NOT NULL,
    event_name VARCHAR(120) NOT NULL,
    event_type VARCHAR(40) NOT NULL,
    discount_pct NUMERIC(5,2) NOT NULL,
    mrp_inr INTEGER NOT NULL,
    sale_price_inr INTEGER NOT NULL,
    cost_inr INTEGER NOT NULL,
    gross_margin_pct NUMERIC(5,2) NOT NULL,
    units_sold INTEGER NOT NULL DEFAULT 0,
    revenue_inr INTEGER NOT NULL DEFAULT 0,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    notes TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (sku, event_name, start_date)
  );

  CREATE INDEX IF NOT EXISTS idx_discount_history_product_id ON discount_history (product_id);
  CREATE INDEX IF NOT EXISTS idx_discount_history_event_type ON discount_history (event_type);
  CREATE INDEX IF NOT EXISTS idx_discount_history_event_name ON discount_history (event_name);
  CREATE INDEX IF NOT EXISTS idx_discount_history_start_date ON discount_history (start_date);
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
 * Ensure the target database in DATABASE_URL exists; create it via the
 * maintenance "postgres" database if PostgreSQL reports 3D000.
 * @returns {Promise<void>}
 */
async function ensureDatabaseExists() {
  const parsedUrl = new URL(process.env.DATABASE_URL);
  const dbName = decodeURIComponent(parsedUrl.pathname.replace(/^\/+/, ''));

  console.log(
    `Checking PostgreSQL connectivity -> host: ${parsedUrl.hostname}:${parsedUrl.port || 5432}, db: ${dbName}, ssl: ${Boolean(getSslConfig())}`
  );

  try {
    await pool.query('SELECT 1');
    return;
  } catch (err) {
    if (err.code !== '3D000') {
      throw err;
    }
  }

  if (!dbName) {
    throw new Error('DATABASE_URL must specify a target database name.');
  }

  if (!/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(dbName)) {
    throw new Error(`Invalid target database name "${dbName}" in DATABASE_URL.`);
  }

  const maintenanceUrl = new URL(process.env.DATABASE_URL);
  maintenanceUrl.pathname = '/postgres';

  console.log(`Database "${dbName}" does not exist. Creating it via maintenance database...`);

  const connectionTimeoutMs =
    Number.parseInt(process.env.DB_CONNECTION_TIMEOUT_MS, 10) || 15000;

  const maintenancePool = new Pool({
    connectionString: maintenanceUrl.toString(),
    ssl: getSslConfig(),
    max: 1,
    connectionTimeoutMillis: connectionTimeoutMs,
  });

  try {
    const existsRes = await maintenancePool.query(
      'SELECT 1 FROM pg_database WHERE datname = $1;',
      [dbName]
    );

    if (existsRes.rowCount === 0) {
      const safeIdentifier = `"${dbName.replace(/"/g, '""')}"`;
      try {
        await maintenancePool.query(`CREATE DATABASE ${safeIdentifier};`);
        console.log(`Database "${dbName}" created successfully.`);
      } catch (createErr) {
        // Ignore race condition if another ECS task created the database simultaneously.
        if (createErr.code !== '42P04' && createErr.code !== '23505') {
          throw createErr;
        }
      }
    }
  } finally {
    await maintenancePool.end();
  }
}

/**
 * Initialize PostgreSQL extensions, tables, and indexes for stride-copilot-ai.
 * @param {{ closePool?: boolean }} [options]
 * @returns {Promise<void>}
 */
async function initDb({ closePool = true } = {}) {
  await ensureDatabaseExists();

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
    await client.query(CREATE_DISCOUNT_HISTORY_TABLE_SQL);
    await client.query(CREATE_POLICY_CHUNKS_TABLE_SQL);
    await client.query('COMMIT');

    console.log('Tables and indexes verified/created: products, discount_history, policy_chunks.');
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      // Ignore rollback errors if no transaction is active.
    }
    throw err;
  } finally {
    client.release();
    if (closePool) {
      await pool.end();
    }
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

module.exports = { initDb, ensureDatabaseExists };

