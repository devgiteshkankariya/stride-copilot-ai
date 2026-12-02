const { Pool } = require('pg');
require('dotenv').config();

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL environment variable is required');
}

/**
 * Compute PostgreSQL SSL configuration based on DB_SSL and NODE_ENV.
 * @returns {boolean | { rejectUnauthorized: boolean }}
 */
function getSslConfig() {
  const useSsl =
    process.env.DB_SSL === 'true' ||
    (process.env.NODE_ENV === 'production' && process.env.DB_SSL !== 'false');

  return useSsl
    ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED === 'true' }
    : false;
}

const connectionTimeoutMs =
  Number.parseInt(process.env.DB_CONNECTION_TIMEOUT_MS, 10) || 15000;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: getSslConfig(),
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: connectionTimeoutMs,
});

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL idle client error:', err);
});

/**
 * Execute a parameterized SQL query against the PostgreSQL pool.
 * @param {string} text
 * @param {Array} [params]
 * @returns {Promise<import('pg').QueryResult>}
 */
function query(text, params) {
  return pool.query(text, params);
}

/**
 * Verify database connectivity using a pooled client.
 * @returns {Promise<void>}
 */
async function testConnection() {
  const client = await pool.connect();
  try {
    await client.query('SELECT 1');
  } finally {
    client.release();
  }
}

module.exports = {
  pool,
  query,
  testConnection,
  getSslConfig,
};

