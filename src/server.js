require('dotenv').config();
const express = require('express');
const cors = require('cors');
const swaggerUi = require('swagger-ui-express');
const { pool, query } = require('./config/db');
const { initDb } = require('./db/initDb');
const { seedCatalog } = require('./db/seedCatalog');
const { seedPmHistory } = require('./db/seedPmHistory');
const productRoutes = require('./routes/productRoutes');
const vectorRoutes = require('./routes/vectorRoutes');
const openApiSpec = require('./docs/openapi');

const app = express();
const PORT = Number.parseInt(process.env.PORT, 10) || 3000;

let dbReady = false;
let lastInitError = null;
let initInFlight = null;

async function ensureSchemaAndSeed() {
  if (initInFlight) {
    return initInFlight;
  }

  initInFlight = (async () => {
    await initDb({ closePool: false });

    if (process.env.AUTO_SEED_ON_EMPTY === 'true') {
      const countRes = await query('SELECT COUNT(*)::INTEGER AS total FROM products;');
      if (countRes.rows[0].total === 0) {
        await seedCatalog({ closePool: false });
        await seedPmHistory({ closePool: false });
      }
    }

    dbReady = true;
    lastInitError = null;
  })().finally(() => {
    initInFlight = null;
  });

  return initInFlight;
}

const corsOriginEnv = (process.env.CORS_ORIGIN || '*').trim();
const corsOptions =
  corsOriginEnv === '*'
    ? { origin: '*' }
    : {
        origin: corsOriginEnv
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
      };

app.use(cors(corsOptions));
app.use(express.json({ limit: '5mb' }));

app.get('/', (req, res) => {
  res.redirect('/api/docs');
});

app.get('/api/docs.json', (req, res) => {
  res.json(openApiSpec);
});

app.use(
  '/api/docs',
  swaggerUi.serve,
  swaggerUi.setup(openApiSpec, {
    customSiteTitle: 'Stride Copilot AI — API Docs',
  })
);

app.get('/api/health', async (req, res, next) => {
  try {
    if (!dbReady && process.env.AUTO_INIT_DB !== 'false') {
      if (initInFlight) {
        return res.status(503).json({
          status: 'initializing',
          database: 'connecting',
          timestamp: new Date().toISOString(),
        });
      }

      if (lastInitError) {
        try {
          await ensureSchemaAndSeed();
        } catch (initErr) {
          lastInitError = initErr.message;
          return res.status(503).json({
            status: 'degraded',
            database: 'unavailable',
            message: initErr.message,
            timestamp: new Date().toISOString(),
          });
        }
      }
    }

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
app.use('/api', vectorRoutes);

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

  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({
      error: 'Payload Too Large',
      message: 'Request payload exceeds the 5MB limit.',
    });
  }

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

async function initializeDatabaseWithRetry(maxAttempts = 3, delayMs = 3000) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await ensureSchemaAndSeed();
      return;
    } catch (err) {
      lastInitError = err.message;
      console.error(
        `Database initialization attempt ${attempt}/${maxAttempts} failed: ${err.message}`
      );
      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
}

async function startServer() {
  const server = app.listen(PORT, () => {
    console.log(`stride-copilot-ai server listening on http://localhost:${PORT}`);
  });

  if (process.env.AUTO_INIT_DB !== 'false') {
    initializeDatabaseWithRetry().catch((err) => {
      lastInitError = err.message;
      console.error('Background database initialization failed:', err);
    });
  } else {
    dbReady = true;
  }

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

