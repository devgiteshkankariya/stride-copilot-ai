require('dotenv').config();
const express = require('express');
const { pool, query } = require('./config/db');
const { initDb } = require('./db/initDb');
const { seedCatalog } = require('./db/seedCatalog');
const productRoutes = require('./routes/productRoutes');

const app = express();
const PORT = Number.parseInt(process.env.PORT, 10) || 3000;

app.use(express.json());

app.get('/api/health', async (req, res, next) => {
  try {
    const [extResult, countResult] = await Promise.all([
      query("SELECT extname, extversion FROM pg_extension WHERE extname = 'vector';"),
      query('SELECT COUNT(*)::INTEGER AS total_products FROM products;'),
    ]);

    const pgvector = extResult.rows[0] || null;
    const totalProducts = countResult.rows[0].total_products;
    const healthy = Boolean(pgvector);

    return res.status(healthy ? 200 : 503).json({
      status: healthy ? 'ok' : 'degraded',
      database: 'connected',
      pgvector,
      catalog: {
        totalProducts,
      },
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return next(err);
  }
});

app.use('/api/products', productRoutes);

// 404 fallback for unmatched routes
app.use((req, res) => {
  res.status(404).json({
    error: 'Not Found',
    message: `Route ${req.method} ${req.originalUrl} does not exist.`,
  });
});

// Global error-handling middleware
app.use((err, req, res, next) => {
  console.error(`[ERROR] ${req.method} ${req.originalUrl}:`, err);

  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({
      error: 'Bad Request',
      message: 'Invalid JSON request payload.',
    });
  }

  const statusCode = err && Number.isInteger(err.status) ? err.status : 500;
  const isDbError = Boolean(err && (err.code || err.severity || err.routine));

  return res.status(statusCode).json({
    error: statusCode >= 500 ? 'Internal Server Error' : 'Request Error',
    message:
      statusCode >= 500 && isDbError
        ? 'A database error occurred while processing the request.'
        : err.message || 'An unexpected error occurred.',
  });
});

async function startServer() {
  if (process.env.AUTO_INIT_DB !== 'false') {
    await initDb({ closePool: false });
  }

  if (process.env.AUTO_SEED_ON_EMPTY === 'true') {
    const countRes = await query('SELECT COUNT(*)::INTEGER AS total FROM products;');
    if (countRes.rows[0].total === 0) {
      await seedCatalog({ closePool: false });
    }
  }

  const server = app.listen(PORT, () => {
    console.log(`stride-copilot-ai server listening on http://localhost:${PORT}`);
  });

  const shutdown = (signal) => {
    console.log(`Received ${signal}. Shutting down gracefully...`);
    server.close(async () => {
      try {
        await pool.end();
      } catch (err) {
        console.error('Error closing PostgreSQL pool:', err);
      }
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

module.exports = app;

