# stride-copilot-ai

Production-style Node.js (CommonJS) backend for an e-commerce footwear catalog platform, built on Express, PostgreSQL, and `pgvector` to power AI-driven catalog search, policy retrieval, and Product Manager discount & margin insights.

## Tech Stack

- **Runtime**: Node.js (CommonJS)
- **API Framework**: Express 5
- **Database**: PostgreSQL + `pgvector` (AWS RDS-ready SSL toggle via `DB_SSL`)
- **Cloud SDK**: `aws-sdk`

## Project Structure

```text
src/
├── config/
│   └── db.js                 # pg.Pool singleton with SSL toggle & idle error handling
├── controllers/
│   └── productController.js  # Paginated catalog listing & parameterized ID lookup
├── db/
│   ├── initDb.js             # Enables pgvector & creates products / policy_chunks schemas + indexes
│   └── seedCatalog.js        # Idempotent 10,000-row batched footwear catalog seeder
├── routes/
│   └── productRoutes.js      # /api/products route definitions
└── server.js                 # Express entrypoint, /api/health, and global error middleware
```

## Getting Started

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Configure environment**

   Copy `.env.example` to `.env` and fill in your PostgreSQL connection details:

   ```bash
   cp .env.example .env
   ```

   Set `DB_SSL=true` when connecting to AWS RDS PostgreSQL.

3. **Initialize database schema & `pgvector`**

   ```bash
   npm run db:init
   ```

4. **Seed 10,000 footwear catalog products**

   ```bash
   npm run db:seed
   ```

5. **Start the API server**

   ```bash
   npm start
   ```

## API Endpoints

- `GET /api/health` — Checks PostgreSQL connectivity, active `pgvector` extension version, and `products` row count.
- `GET /api/products?limit=20&offset=0` — Paginated product list (`limit` max `100`, ordered by `id ASC`).
- `GET /api/products/:id` — Fetch a single footwear product by numeric ID (`400` on invalid ID, `404` if not found).
- `POST /api/products` — Create a single footwear product (`201` on success, `400` on validation errors, `409` on duplicate SKU).
- `POST /api/products/bulk` — Bulk insert or upsert up to `2,000` footwear products per request in transactional batches of `500` (`?onConflict=ignore|update`).
- `POST /api/products/seed` — Trigger the idempotent 10,000-row footwear catalog seed over HTTP.

